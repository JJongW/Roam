import { beforeEach, describe, expect, it } from "vitest";
import { activeExhibitionIds, planBoardWants, planEpisodeFixes, thanksLog, type IgMedia } from "./autolink";
import { runCardNewsAutoLink } from "./autolink-server";
import { getRepository } from "@/lib/repositories";
import { CARD_NEWS_EPISODE_ENTITY, loadCardNewsAdminEdits } from "./admin-edits";
import type { CardNewsEpisode } from "@/lib/types";

const ep = (o: Partial<CardNewsEpisode> & { id: string; no: number }): CardNewsEpisode => ({
  exhibitionId: "exh_a",
  title: `${o.no}편`,
  status: "scheduled",
  slideCount: null,
  plannedAt: null,
  postedAt: null,
  permalink: null,
  mediaId: null,
  exportDir: null,
  note: null,
  brands: [],
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  ...o,
});
const m = (id: string, timestamp: string): IgMedia => ({ id, timestamp, permalink: `https://www.instagram.com/p/${id}/` });
const NOW = Date.parse("2026-12-20T12:00:00Z");

describe("planEpisodeFixes", () => {
  it("올릴 시각 -30분 ~ +3시간 안 게시물 중 가장 가까운 것을 잇고, 이미 이어진 게시물은 쓰지 않는다", () => {
    const eps = [
      ep({ id: "e1", no: 1, plannedAt: "2026-12-20T09:00:00Z" }),
      ep({ id: "e2", no: 2, status: "posted", postedAt: "2026-12-19T09:00:00Z", plannedAt: "2026-12-19T09:00:00Z", mediaId: "111", permalink: "https://www.instagram.com/p/111/" }),
    ];
    const media = [m("111", "2026-12-20T09:05:00Z"), m("222", "2026-12-20T08:40:00Z"), m("333", "2026-12-20T11:30:00Z"), m("444", "2026-12-20T12:30:00Z")];
    const { fixes } = planEpisodeFixes(eps, media, NOW);
    expect(fixes).toHaveLength(1);
    expect(fixes[0].patch).toEqual({ status: "posted", postedAt: "2026-12-20T08:40:00Z", permalink: "https://www.instagram.com/p/222/", mediaId: "222" });
  });

  it("창 밖 게시물은 잇지 않고, 올릴 시각이 20분 넘게 지났으면 알린다. 아직 30분 전이면 보지도 않는다", () => {
    const late = planEpisodeFixes([ep({ id: "e1", no: 9, plannedAt: "2026-12-20T10:00:00Z" })], [m("1", "2026-12-16T09:00:00Z")], NOW);
    expect(late.fixes).toEqual([]);
    expect(late.notes[0]).toContain("9편");
    const early = planEpisodeFixes([ep({ id: "e1", no: 3, plannedAt: "2026-12-20T13:00:00Z" })], [m("1", "2026-12-20T12:00:00Z")], NOW);
    expect(early.fixes).toEqual([]);
    expect(early.notes).toEqual([]);
  });

  it("올림인데 media id만 비면 같은 주소 게시물로 채운다(주소 끝 / 와 ? 무시)", () => {
    const e = ep({ id: "e1", no: 4, status: "posted", postedAt: "2026-12-18T09:00:00Z", plannedAt: "2026-12-18T09:00:00Z", permalink: "https://www.instagram.com/p/555?igsh=x" });
    const { fixes } = planEpisodeFixes([e], [m("555", "2026-12-18T09:00:00Z")], NOW);
    expect(fixes[0].patch).toEqual({ mediaId: "555" });
  });

  it("올린 편의 빈 올릴 시각과 시각 미정 자리값은 올린 시각으로 채운다", () => {
    const blank = ep({ id: "e1", no: 2, status: "posted", postedAt: "2026-12-16T09:00:00Z", mediaId: "1", permalink: "x" });
    const tentative = ep({ id: "e2", no: 10, status: "posted", postedAt: "2026-12-17T09:00:00Z", plannedAt: "2026-12-17T03:00:00Z", plannedTentative: true, mediaId: "2", permalink: "y" });
    const { fixes } = planEpisodeFixes([blank, tentative], [], NOW);
    expect(fixes.map((f) => f.patch)).toEqual([
      { plannedAt: "2026-12-16T09:00:00Z" },
      { plannedAt: "2026-12-17T09:00:00Z", plannedTentative: false },
    ]);
  });

  it("시각 미정 편과 보류 편에는 게시물을 잇지 않는다", () => {
    const eps = [ep({ id: "e1", no: 1, plannedAt: "2026-12-20T09:00:00Z", plannedTentative: true }), ep({ id: "e2", no: 2, plannedAt: "2026-12-20T09:00:00Z", status: "held" })];
    expect(planEpisodeFixes(eps, [m("1", "2026-12-20T09:00:00Z")], NOW).fixes).toEqual([]);
  });
});

describe("activeExhibitionIds, planBoardWants, thanksLog", () => {
  it("올리지 않은 편이 있거나 14일 안에 올린 편이 있는 박람회만 본다", () => {
    const eps = [
      ep({ id: "a", no: 1, exhibitionId: "old", status: "posted", postedAt: "2026-11-01T00:00:00Z" }),
      ep({ id: "b", no: 1, exhibitionId: "recent", status: "posted", postedAt: "2026-12-15T00:00:00Z" }),
      ep({ id: "c", no: 1, exhibitionId: "open" }),
    ];
    expect([...activeExhibitionIds(eps, NOW)].sort()).toEqual(["open", "recent"]);
  });

  it("올린 편 브랜드는 업로드 완료 둘, 확답 칩은 card-confirm(keep)", () => {
    const brand = (participantId: string, confirm: "confirmed" | "sent") => ({ episodeId: "x", participantId, name: participantId, slideNo: null, confirm, note: null, updatedAt: "" });
    const wants = planBoardWants([
      ep({ id: "p", no: 1, status: "posted", postedAt: "2026-12-19T00:00:00Z", brands: [brand("pt1", "sent")] }),
      ep({ id: "q", no: 2, brands: [{ ...brand("pt2", "confirmed"), confirmBasis: "brand_reply" }] }),
    ]);
    expect(wants.get("pt1")!.map((w) => w.action)).toEqual([
      { type: "toggle-check", key: "image-uploaded", on: true },
      { type: "toggle-check", key: "text-uploaded", on: true },
    ]);
    expect(wants.get("pt2")!.map((w) => w.action)).toEqual([{ type: "card-confirm", photo: "keep", basis: "brand_reply" }]);
  });

  it("감사 답장 기록은 보드 버튼(thanks, 보냄)과 Aside 문장을 세고 게시 알림과 장 미리보기는 뺀다", () => {
    expect(thanksLog([{ direction: "outbound", kind: "thanks", summary: "감사 답장 보냄" }])).not.toBeNull();
    expect(thanksLog([{ direction: "internal", kind: "other", summary: "DM 보냄: 허락 감사 + 사진 부탁" }])).not.toBeNull();
    expect(thanksLog([{ direction: "outbound", kind: "message", summary: "게시 알림 보냄(14편, DM)" }])).toBeNull();
    expect(thanksLog([{ direction: "internal", kind: "other", summary: "장 미리보기 DM 보냄, 감사" }])).toBeNull();
  });
});

describe("runCardNewsAutoLink(mock 저장소)", () => {
  beforeEach(() => {
    (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  });

  it("드라이런은 쓰지 않고, --apply면 편을 잇고 자동 잇기 기록이 파일 들이기에서 보호된다", async () => {
    const repo = await getRepository();
    const ex = (await repo.listExhibitions({ limit: 1 })).data[0];
    const e = await repo.upsertCardNewsEpisode(ex.id, 1, { title: "첫 편", status: "scheduled", plannedAt: "2026-12-20T09:00:00Z" });
    const graph = async () => ({ data: [m("777", "2026-12-20T09:10:00Z")] });
    const dry = await runCardNewsAutoLink({ repo, graph, apply: false, nowMs: NOW });
    expect(dry).toMatchObject({ apply: false, episodes: 1, mediaError: null });
    expect((await repo.getCardNewsEpisode(e.id))!.mediaId).toBeNull();
    const done = await runCardNewsAutoLink({ repo, graph, apply: true, nowMs: NOW });
    expect(done.episodes).toBe(1);
    expect(await repo.getCardNewsEpisode(e.id)).toMatchObject({ status: "posted", mediaId: "777", postedAt: "2026-12-20T09:10:00Z" });
    const [log] = await repo.listChanges({ entity: CARD_NEWS_EPISODE_ENTITY, entityId: e.id });
    expect(log).toMatchObject({ source: "card-news-autolink", actor: "카드뉴스 자동 잇기" });
    expect([...(await loadCardNewsAdminEdits(repo, ex.id)).episodes.get(e.id)!]).toContain("mediaId");
    // 두 번째는 고칠 게 없다.
    expect((await runCardNewsAutoLink({ repo, graph, apply: true, nowMs: NOW })).episodes).toBe(0);
  });

  it("토큰이 없으면 게시물 잇기만 빠지고 이유가 남는다", async () => {
    const repo = await getRepository();
    const r = await runCardNewsAutoLink({ repo, graph: null, apply: false, nowMs: NOW });
    expect(r.mediaError).toBe("인스타 토큰이 없어요");
  });
});
