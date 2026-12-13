import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import type { CardNewsEpisode } from "@/lib/types";
import { nextAction, summarizeEpisodes, fromKstInput, toKstInput, formatKst } from "./model";
import { findEpisode, markEpisodePosted } from "./posted";
import { cardNewsEpisodeActionSchema, cardNewsFileSchema, parseEpisodeRef, type CardNewsFile } from "./schema";
import { applyCardNewsSync, formatCardNewsPlan, hasWrites, planCardNewsSync, resolveParticipantByName, statusRollbacks } from "./sync";

type GlobalStore = { __roamStore?: { exhibitorGraph: { participants: { id: string; exhibitorId: string; exhibitionId: string; displayName: string }[] }; cardNewsEpisodes?: unknown[]; cardNewsBrands?: unknown[] } };

async function setup() {
  const repo = new MockRepository();
  const { data } = await repo.listExhibitions({ limit: 1 });
  const fair = data[0];
  const st = (globalThis as unknown as GlobalStore).__roamStore!;
  st.cardNewsEpisodes = [];
  st.cardNewsBrands = [];
  st.exhibitorGraph.participants = st.exhibitorGraph.participants.filter((p) => !p.id.startsWith("xpt_t"));
  st.exhibitorGraph.participants.push(
    { id: "xpt_t1", exhibitorId: "exr_1", exhibitionId: fair.id, displayName: "배지혜" },
    { id: "xpt_t2", exhibitorId: "exr_2", exhibitionId: fair.id, displayName: "가가77페이지 x 새벽감성 1집" },
    { id: "xpt_t3", exhibitorId: "exr_3", exhibitionId: fair.id, displayName: "섬타임즈" },
    { id: "xpt_t4", exhibitorId: "exr_4", exhibitionId: fair.id, displayName: "섬타임즈" },
  );
  const participants = st.exhibitorGraph.participants.filter((p) => p.exhibitionId === fair.id);
  return { repo, fair, participants };
}

function file(fairId: string, slug: string, episodes: CardNewsFile["episodes"]): CardNewsFile {
  return cardNewsFileSchema.parse({ version: "card-news.v1", exhibitionId: fairId, slug, episodes });
}

describe("card-news.v1 파일", () => {
  it("새해 준비상점 시드가 형식에 맞는다", () => {
    const raw = JSON.parse(readFileSync(join(process.cwd(), "data/card-news/newyear-store-2026.json"), "utf8"));
    const f = cardNewsFileSchema.parse(raw);
    expect(f.episodes.map((e) => e.no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(summarizeEpisodes(f.episodes)).toBe("10편 중 7편 올림, 1편 올릴 시각 정함, 2편 브랜드 확인 대기");
    const six = f.episodes.find((e) => e.no === 6)!;
    expect(six.status).toBe("scheduled");
    expect(Date.parse(six.plannedAt!)).toBe(Date.parse("2026-12-04T01:00:00Z"));
    const ten = f.episodes.find((e) => e.no === 10)!;
    expect(ten.brands!.filter((b) => b.participantId === null).map((b) => b.name)).toEqual(["신자매만물상", "다나트", "가가77페이지x새벽감성1집", "섬타임즈"]);
    // 사용자에게 보일 수 있는 글에 "전시"와 가운뎃점이 없다(브랜드 규칙 §1, §5).
    const text = JSON.stringify(f.episodes.map((e) => [e.title, e.note, e.brands?.map((b) => b.note)]));
    expect(text).not.toMatch(/전시|·/);
  });

  it("같은 편 번호가 두 번이면 막는다", () => {
    const r = cardNewsFileSchema.safeParse({
      version: "card-news.v1",
      exhibitionId: "x",
      slug: "x",
      episodes: [
        { no: 1, title: "a", status: "planning" },
        { no: 1, title: "b", status: "planning" },
      ],
    });
    expect(r.success).toBe(false);
  });

  it("시간대 없는 시각은 받지 않는다", () => {
    expect(cardNewsEpisodeActionSchema.safeParse({ action: "plan", plannedAt: "2026-12-04T10:00" }).success).toBe(false);
    expect(cardNewsEpisodeActionSchema.safeParse({ action: "plan", plannedAt: "2026-12-04T10:00:00+09:00" }).success).toBe(true);
  });

  it("편 참조는 slug:번호", () => {
    expect(parseEpisodeRef("newyear-store-2026:6")).toEqual({ slug: "newyear-store-2026", no: 6 });
    expect(parseEpisodeRef("newyear-store-2026")).toBeNull();
    expect(parseEpisodeRef("x:0")).toBeNull();
  });
});

describe("이름으로 출전 찾기", () => {
  const ps = [
    { id: "a", displayName: "가가77페이지 x 새벽감성 1집" },
    { id: "b", displayName: "섬타임즈" },
    { id: "c", displayName: "섬타임즈" },
  ];
  it("띄어쓰기와 문장부호가 달라도 하나면 정한다", () => {
    expect(resolveParticipantByName("가가77페이지x새벽감성1집", ps)).toEqual({ ok: true, id: "a" });
  });
  it("여럿이거나 없으면 정하지 않는다", () => {
    expect(resolveParticipantByName("섬타임즈", ps).ok).toBe(false);
    expect(resolveParticipantByName("다나트", ps).ok).toBe(false);
  });
});

describe("파일 ↔ DB 맞추기(mock)", () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    ctx = await setup();
  });

  it("처음엔 새로 만들고, 다시 돌리면 바뀔 것이 없다", async () => {
    const { repo, fair, participants } = ctx;
    const f = file(fair.id, "x", [
      {
        no: 10,
        title: "브랜드 일곱 곳 더",
        status: "brand_review",
        slideCount: 10,
        brands: [
          { participantId: "xpt_t1", name: "배지혜", slideNo: 2, confirm: "confirmed" },
          { participantId: null, name: "가가77페이지x새벽감성1집", slideNo: 7, confirm: "confirmed" },
          { participantId: null, name: "섬타임즈", slideNo: 8, confirm: "sent" },
        ],
      },
    ]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants);
    expect(plan.episodes[0].kind).toBe("create");
    expect(plan.episodes[0].brands.map((b) => b.participantId)).toEqual(["xpt_t1", "xpt_t2"]);
    // 같은 이름 출전이 둘이라 섬타임즈는 쓰지 않는다.
    expect(plan.episodes[0].unresolved.map((u) => u.name)).toEqual(["섬타임즈"]);
    expect(await applyCardNewsSync(repo, plan)).toEqual({ episodes: 1, brands: 2 });

    const [ep] = await repo.listCardNewsEpisodes({ exhibitionId: fair.id });
    expect(ep.brands.map((b) => [b.slideNo, b.name, b.confirm])).toEqual([
      [2, "배지혜", "confirmed"],
      [7, "가가77페이지 x 새벽감성 1집", "confirmed"],
    ]);
    const again = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants);
    expect(hasWrites(again)).toBe(false);
  });

  it("파일에 적은 칸만 바꾸고, DB에만 있는 편은 지우지 않고 알린다", async () => {
    const { repo, fair, participants } = ctx;
    await repo.upsertCardNewsEpisode(fair.id, 1, { title: "행사 소개", status: "posted", note: "Ted 메모" });
    await repo.upsertCardNewsEpisode(fair.id, 2, { title: "둘째", status: "ready" });
    const f = file(fair.id, "x", [{ no: 2, title: "둘째", status: "posted", postedAt: "2026-11-30T20:03:00+09:00" }]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants);
    expect(plan.episodes[0].kind).toBe("update");
    expect(plan.episodes[0].diffs.map((d) => d.field)).toEqual(["status", "postedAt"]);
    expect(plan.notInFile).toEqual([{ no: 1, title: "행사 소개" }]);
    expect(formatCardNewsPlan(plan).join("\n")).toContain("파일에 없음  1편 행사 소개");
    await applyCardNewsSync(repo, plan);
    const eps = await repo.listCardNewsEpisodes({ exhibitionId: fair.id });
    expect(eps.map((e) => [e.no, e.status, e.note])).toEqual([
      [1, "posted", "Ted 메모"],
      [2, "posted", null],
    ]);
    // 같은 순간을 다른 시간대로 적어도 같다고 본다.
    const same = file(fair.id, "x", [{ no: 2, title: "둘째", status: "posted", postedAt: "2026-11-30T11:03:00Z" }]);
    expect(hasWrites(planCardNewsSync(same, eps, participants))).toBe(false);
  });

  it("사람 없이 쓸 때 막을 상태 되돌리기를 찾는다", async () => {
    const { repo, fair, participants } = ctx;
    await repo.upsertCardNewsEpisode(fair.id, 1, { title: "올림", status: "posted" });
    await repo.upsertCardNewsEpisode(fair.id, 2, { title: "보류", status: "held" });
    await repo.upsertCardNewsEpisode(fair.id, 3, { title: "준비", status: "ready" });
    await repo.upsertCardNewsEpisode(fair.id, 4, { title: "기획", status: "planning" });
    const cur = await repo.listCardNewsEpisodes({ exhibitionId: fair.id });
    const back = file(fair.id, "x", [
      { no: 1, title: "올림", status: "scheduled" },
      { no: 2, title: "보류", status: "ready" },
      { no: 3, title: "준비", status: "making" },
      { no: 4, title: "기획", status: "ready" },
      { no: 5, title: "새 편", status: "planning" },
    ]);
    expect(statusRollbacks(planCardNewsSync(back, cur, participants))).toEqual([
      { no: 1, from: "posted", to: "scheduled" },
      { no: 2, from: "held", to: "ready" },
      { no: 3, from: "ready", to: "making" },
    ]);
    // 앞으로 가기, 보류로 바꾸기, 같은 상태는 막지 않는다.
    const ok = file(fair.id, "x", [
      { no: 1, title: "올림", status: "posted", note: "메모" },
      { no: 3, title: "준비", status: "held" },
      { no: 4, title: "기획", status: "scheduled" },
    ]);
    expect(statusRollbacks(planCardNewsSync(ok, cur, participants))).toEqual([]);
  });

  it("다른 박람회 출전 id는 쓰지 않는다", async () => {
    const { repo, fair, participants } = ctx;
    const f = file(fair.id, "x", [{ no: 1, title: "a", status: "making", brands: [{ participantId: "xpt_남의것", name: "남", confirm: "sent" }] }]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants);
    expect(plan.episodes[0].brands).toEqual([]);
    expect(plan.episodes[0].unresolved[0].reason).toContain("이 박람회 출전이 아니에요");
  });

  it("ig:publish --episode: 찾기는 읽기만, 표시는 올림과 media id를 쓴다", async () => {
    const { repo, fair } = ctx;
    await repo.upsertCardNewsEpisode(fair.id, 6, { title: "새해 도서전 2", status: "ready" });
    const slug = fair.slug;
    expect((await findEpisode(repo, `${slug}:7`)).ok).toBe(false);
    const found = await findEpisode(repo, `${slug}:6`);
    expect(found.ok && found.episode.status).toBe("ready");
    const r = await markEpisodePosted(repo, `${slug}:6`, { mediaId: "123", permalink: "https://www.instagram.com/p/abc/" }, "2026-12-04T01:00:00.000Z");
    expect(r.ok).toBe(true);
    const [ep] = await repo.listCardNewsEpisodes({ exhibitionId: fair.id });
    expect([ep.status, ep.mediaId, ep.permalink, ep.postedAt]).toEqual(["posted", "123", "https://www.instagram.com/p/abc/", "2026-12-04T01:00:00.000Z"]);
  });
});

describe("요약과 다음 할 일", () => {
  const ep = (no: number, status: CardNewsEpisode["status"], extra: Partial<CardNewsEpisode> = {}): CardNewsEpisode => ({
    id: `e${no}`,
    exhibitionId: "f",
    no,
    title: `${no}`,
    status,
    slideCount: null,
    plannedAt: null,
    postedAt: null,
    permalink: null,
    mediaId: null,
    exportDir: null,
    note: null,
    brands: [],
    createdAt: "",
    updatedAt: "",
    ...extra,
  });

  it("편이 없으면 그렇게 말한다", () => {
    expect(summarizeEpisodes([])).toBe("아직 편이 없어요");
    expect(nextAction([])).toBeNull();
  });

  it("브랜드 답을 기다리는 곳 이름을 댄다", () => {
    const b = (name: string, confirm: "sent" | "confirmed") => ({ episodeId: "e9", participantId: name, name, slideNo: null, confirm, note: null, updatedAt: "" });
    const eps = [ep(1, "posted"), ep(9, "brand_review", { brands: [b("메바럽", "sent"), b("감도", "confirmed")] })];
    expect(nextAction(eps)).toBe("9편 브랜드 답을 기다려요(메바럽)");
    expect(nextAction([...eps, ep(6, "scheduled", { plannedAt: "2026-12-04T01:00:00Z" })])).toBe("6편을 정한 시각에 올려요");
  });

  it("한국 시각 칸과 표시", () => {
    expect(fromKstInput("2026-12-04T10:00")).toBe("2026-12-04T10:00:00+09:00");
    expect(fromKstInput("")).toBeNull();
    expect(toKstInput("2026-12-04T01:00:00Z")).toBe("2026-12-04T10:00");
    expect(formatKst("2026-12-03T10:15:00Z")).toBe("12월 3일 19:15");
  });
});
