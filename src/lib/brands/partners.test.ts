import { describe, expect, it } from "vitest";
import { buildPartners, filterCounts, matchesQuery, relationText, sortPartners, type PermissionRecord } from "./partners";
import type { CardNewsEpisode } from "@/lib/types";

const TODAY = "2026-12-07";
const exhibitions = [
  { id: "past", name: "새해 준비상점", startDate: "2026-12-04", endDate: "2026-12-06" },
  { id: "older", name: "서울디자인페스티벌", startDate: "2026-11-26", endDate: "2026-11-29" },
  { id: "next", name: "서울일러스트레이션페어", startDate: "2026-12-24", endDate: "2026-12-27" },
  { id: "later", name: "K-일러스트페어", startDate: "2027-02-04", endDate: "2027-02-07" },
];
const graph = {
  exhibitors: [
    { id: "a", canonicalName: "가브랜드" },
    { id: "b", canonicalName: "나브랜드" },
    { id: "c", canonicalName: "다브랜드" },
  ],
  participants: [
    { id: "a-past", exhibitorId: "a", exhibitionId: "past", displayName: "가브랜드" },
    { id: "a-next", exhibitorId: "a", exhibitionId: "next", displayName: "가브랜드" },
    { id: "b-older", exhibitorId: "b", exhibitionId: "older", displayName: "나브랜드" },
    { id: "b-next", exhibitorId: "b", exhibitionId: "next", displayName: "나 브랜드" },
    { id: "c-next", exhibitorId: "c", exhibitionId: "next", displayName: "다브랜드" },
  ],
};
const perm = (o: Partial<PermissionRecord>): PermissionRecord => ({ status: "not-sent", sentAt: null, reply: null, allowedUse: [], photoSource: null, ...o });
const episode = { id: "ep1", exhibitionId: "past", no: 3, status: "posted", brands: [{ participantId: "a-past" }] } as unknown as CardNewsEpisode;

function build(over: { permissions?: Map<string, PermissionRecord>; dnc?: string[]; links?: { id: string; fromExhibitorId?: string; target: { exhibitorId: string } }[] } = {}) {
  return buildPartners({
    graph,
    exhibitions,
    permissions:
      over.permissions ??
      new Map([
        ["a-past", perm({ status: "granted", sentAt: "2026-11-24", allowedUse: ["sent-photo", "tag"], photoSource: "/Volumes/One Touch/가브랜드/" })],
        ["b-older", perm({ status: "declined", reply: "이번엔 어려워요" })],
      ]),
    outreach: new Map((over.dnc ?? []).map((id) => [id, { handle: null, doNotContact: true }])),
    episodes: [episode],
    links: (over.links ?? []) as never,
    today: TODAY,
  });
}

describe("브랜드 파트너", () => {
  it("허락은 행사마다 따로다. 지난 허락을 다음 행사로 넘기지 않는다", () => {
    const a = build().find((p) => p.exhibitorId === "a")!;
    expect(a.relation).toBe("granted");
    // 지난 행사 허락이 다음 행사 허락처럼 읽히지 않게 알약에 행사 이름. 다음 행사 칸은 아직 안 물음.
    expect(relationText(a)).toBe("허락함(새해 준비상점)");
    expect(a.next?.status).toBe("not-sent");
    expect(a.history.map((h) => [h.exhibitionId, h.status])).toEqual([
      ["next", "not-sent"],
      ["past", "granted"],
    ]);
    expect(a.next?.exhibitionId).toBe("next");
    expect(a.lastGrant?.allowedUse).toEqual(["sent-photo", "tag"]);
    expect(a.history.find((h) => h.exhibitionId === "past")?.photoSource).toBe("/Volumes/One Touch/가브랜드/");
    expect(a.episodes).toEqual([{ id: "ep1", label: "카드뉴스 새해 준비상점 3편", status: expect.any(String) }]);
    // 허락한 브랜드는 다시 연락할 곳이 아니다(거절이 없으니까).
    expect(a.reContact).toBeNull();
  });

  it("지난 행사에서 거절하고 다음 행사 명단에 있으면 다시 연락할 곳, 지난 거절을 같이 준다", () => {
    const b = build().find((p) => p.exhibitorId === "b")!;
    expect(b.relation).toBe("declined");
    expect(b.reContact?.past).toMatchObject({ exhibitionId: "older", status: "declined", detail: '"이번엔 어려워요"' });
    expect(b.reContact?.next.exhibitionId).toBe("next");
  });

  it("다음 행사는 가장 가까운 하나만 본다. 거기에 이미 물었으면 더 뒤 행사가 안 물음이어도 아니다", () => {
    const g = { ...graph, participants: [...graph.participants, { id: "b-later", exhibitorId: "b", exhibitionId: "later", displayName: "나브랜드" }] };
    const run = (perms: [string, PermissionRecord][]) =>
      buildPartners({ graph: g, exhibitions, permissions: new Map(perms), outreach: new Map(), episodes: [], links: [], today: TODAY }).find(
        (p) => p.exhibitorId === "b",
      )!;
    expect(run([["b-older", perm({ status: "declined" })], ["b-next", perm({ status: "sent" })]]).reContact).toBeNull();
    expect(run([["b-older", perm({ status: "declined" })]]).reContact?.next.exhibitionId).toBe("next");
  });

  it("거절한 뒤 더 최근 끝난 행사에서 허락했으면 다시 연락할 곳이 아니다", () => {
    const g = { ...graph, participants: [...graph.participants, { id: "b-past", exhibitorId: "b", exhibitionId: "past", displayName: "나브랜드" }] };
    const run = (perms: [string, PermissionRecord][]) =>
      buildPartners({ graph: g, exhibitions, permissions: new Map(perms), outreach: new Map(), episodes: [], links: [], today: TODAY }).find(
        (p) => p.exhibitorId === "b",
      )!;
    const later = run([["b-older", perm({ status: "declined" })], ["b-past", perm({ status: "granted" })]]);
    expect(later.reContact).toBeNull();
    expect(relationText(later)).toBe("허락함(새해 준비상점)");
    // 더 최근 행사에 기록이 없으면 그 전 거절이 가장 최근 기록이라 다시 연락할 곳이다.
    expect(run([["b-older", perm({ status: "declined" })]]).reContact?.past.exhibitionId).toBe("older");
  });

  it("다음 행사에 이미 물었거나 연락 금지면 다시 연락할 곳이 아니다", () => {
    const asked = build({
      permissions: new Map([
        ["b-older", perm({ status: "declined" })],
        ["b-next", perm({ status: "sent", sentAt: "2026-12-06" })],
      ]),
    }).find((p) => p.exhibitorId === "b")!;
    expect(asked.reContact).toBeNull();
    expect(asked.relation).toBe("waiting");
    const dnc = build({ dnc: ["b"] }).find((p) => p.exhibitorId === "b")!;
    expect(dnc.reContact).toBeNull();
    expect(dnc.relation).toBe("dnc");
  });

  it("기록이 없으면 아직 안 물음, 연결 확인 짝이 걸리면 연결 확인", () => {
    const list = build({ links: [{ id: "L1", fromExhibitorId: "c", target: { exhibitorId: "a" } }] });
    const c = list.find((p) => p.exhibitorId === "c")!;
    expect(c.relation).toBe("link");
    expect(c.linkIds).toEqual(["L1"]);
    expect(list.find((p) => p.exhibitorId === "a")!.linkIds).toEqual(["L1"]);
    expect(build().find((p) => p.exhibitorId === "c")!.relation).toBe("not-asked");
    expect(relationText(c)).toBe("연결 확인");
  });

  it("거르기 수, 찾기, 정렬", () => {
    const list = build({ dnc: ["c"] });
    expect(filterCounts(list)).toEqual({ all: 3, granted: 1, recontact: 1, dnc: 1, link: 0 });
    const b = list.find((p) => p.exhibitorId === "b")!;
    expect(matchesQuery(b, "나 브랜드")).toBe(true);
    expect(matchesQuery(b, "가브")).toBe(false);
    expect(sortPartners(list).map((p) => p.exhibitorId)).toEqual(["a", "b", "c"]);
  });
});
