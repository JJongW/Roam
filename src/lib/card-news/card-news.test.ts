import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import type { CardNewsEpisode } from "@/lib/types";
import { nextAction, summarizeEpisodes, fromKstInput, toKstInput, formatKst } from "./model";
import { findEpisode, markEpisodePosted } from "./posted";
import { cardNewsEpisodeActionSchema, cardNewsFileSchema, parseEpisodeRef, type CardNewsFile } from "./schema";
import { adminEditsFrom, brandEntityId, emptyAdminEdits } from "./admin-edits";
import { applyCardNewsSync, formatCardNewsPlan, hasWrites, planCardNewsSync, resolveParticipantByName } from "./sync";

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

  it("관리자에서 정한 올릴 시각은 파일이 되돌리지 않고 알리기만 한다", async () => {
    const { repo, fair, participants } = ctx;
    // 관리자에서 12-14 15:00으로 바꾼 편. 파일엔 예전 11:00이 남아 있다.
    await repo.upsertCardNewsEpisode(fair.id, 1, { title: "행사 소개", status: "scheduled", plannedAt: "2026-12-14T06:00:00.000Z" });
    const f = file(fair.id, "x", [{ no: 1, title: "행사 소개", status: "scheduled", plannedAt: "2026-12-14T11:00:00+09:00" }]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants);
    expect(plan.episodes[0].kind).toBe("same");
    expect(plan.episodes[0].plannedKept).toEqual({ db: "2026-12-14T06:00:00.000Z", file: "2026-12-14T11:00:00+09:00" });
    expect(hasWrites(plan)).toBe(false);
    expect(formatCardNewsPlan(plan).join("\n")).toContain("--planned-from-file");
    // 파일이 null로 비우려 해도 정한 시각은 둔다.
    const cleared = file(fair.id, "x", [{ no: 1, title: "행사 소개", status: "scheduled", plannedAt: null }]);
    expect(hasWrites(planCardNewsSync(cleared, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants))).toBe(false);
    // 같은 시각이면 알리지도 않는다.
    const sameAt = file(fair.id, "x", [{ no: 1, title: "행사 소개", status: "scheduled", plannedAt: "2026-12-14T15:00:00+09:00" }]);
    expect(planCardNewsSync(sameAt, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants).episodes[0].plannedKept).toBeNull();
    // --planned-from-file이면 파일로 덮는다.
    const forced = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants, { plannedFromFile: true });
    expect(forced.episodes[0].diffs.map((d) => d.field)).toEqual(["plannedAt"]);
    expect(forced.episodes[0].plannedKept).toBeNull();
  });

  it("관리자에서 고친 상태와 확답은 파일이 덮지 않고, 안 건드린 칸과 새 브랜드 줄은 채운다", async () => {
    const { repo, fair, participants } = ctx;
    const ep = await repo.upsertCardNewsEpisode(fair.id, 1, { title: "행사 소개", status: "brand_review" });
    await repo.upsertCardNewsEpisodeBrand(ep.id, "xpt_t1", { confirm: "sent", slideNo: 2 });
    // 관리자에서 상태를 준비 끝으로, 배지혜 확답을 확인으로 바꾼 기록(route가 남기는 것과 같은 모양).
    await repo.updateCardNewsEpisode(ep.id, { status: "ready" });
    await repo.upsertCardNewsEpisodeBrand(ep.id, "xpt_t1", { confirm: "confirmed" });
    const edits = adminEditsFrom([
      { entity: "card_news_episode", entityId: ep.id, source: "admin", fieldDiffs: { status: { before: "brand_review", after: "ready" } } },
      { entity: "card_news_episode_brand", entityId: brandEntityId(ep.id, "xpt_t1"), source: "admin", fieldDiffs: { confirm: { before: "sent", after: "confirmed" } } },
    ]);
    // 파일은 아직 예전 값(브랜드 확인 대기, 답 기다림)이고 메모와 새 브랜드가 더 있다.
    const f = file(fair.id, "x", [
      {
        no: 1,
        title: "행사 소개",
        status: "brand_review",
        note: "파일 메모",
        brands: [
          { participantId: "xpt_t1", name: "배지혜", slideNo: 3, confirm: "sent" },
          { participantId: "xpt_t2", name: "가가77페이지 x 새벽감성 1집", slideNo: 4, confirm: "sent" },
        ],
      },
    ]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants, { adminEdits: edits });
    const e = plan.episodes[0];
    expect(e.diffs.map((d) => d.field)).toEqual(["note"]);
    expect(e.kept).toEqual([{ field: "status", db: "ready", file: "brand_review" }]);
    const [t1, t2] = e.brands;
    expect(t1.diffs.map((d) => d.field)).toEqual(["slideNo"]);
    expect(t1.kept).toEqual([{ field: "confirm", db: "confirmed", file: "sent" }]);
    expect(t2.kind).toBe("create");
    const lines = formatCardNewsPlan(plan).join("\n");
    expect(lines).toContain("status: 관리자에서 고친 ready를 두고 파일 값 brand_review는 쓰지 않아요");
    expect(lines).toContain("브랜드 배지혜 confirm: 관리자에서 고친 confirmed를 두고");
    await applyCardNewsSync(repo, plan);
    const [after] = await repo.listCardNewsEpisodes({ exhibitionId: fair.id });
    expect([after.status, after.note]).toEqual(["ready", "파일 메모"]);
    expect(after.brands.map((b) => [b.participantId, b.slideNo, b.confirm])).toEqual([
      ["xpt_t1", 3, "confirmed"],
      ["xpt_t2", 4, "sent"],
    ]);
    // 다시 돌려도 관리자 값을 쓰려 하지 않는다.
    expect(hasWrites(planCardNewsSync(f, [after], participants, { adminEdits: edits }))).toBe(false);
    // 기록이 없으면 예전처럼 파일이 덮고, --admin-from-file이면 기록이 있어도 덮는다.
    expect(planCardNewsSync(f, [after], participants, { adminEdits: emptyAdminEdits() }).episodes[0].diffs.map((d) => d.field)).toEqual(["status"]);
    const forced = planCardNewsSync(f, [after], participants, { adminEdits: edits, adminFromFile: true });
    expect(forced.episodes[0].diffs.map((d) => d.field)).toEqual(["status"]);
    expect(forced.episodes[0].brands[0].diffs.map((d) => d.field)).toEqual(["confirm"]);
  });

  it("브랜드에 remove: true를 적으면 그 줄을 빼고, 없는 줄이면 할 일이 없다(2026-12-22 A2)", async () => {
    const { repo, fair, participants } = ctx;
    const ep = await repo.upsertCardNewsEpisode(fair.id, 19, { title: "빈 편", status: "making" });
    await repo.upsertCardNewsEpisodeBrand(ep.id, "xpt_t1", { confirm: "not_sent", slideNo: 2 });
    const f = file(fair.id, "x", [
      {
        no: 19,
        title: "빈 편",
        status: "making",
        brands: [
          { participantId: "xpt_t1", name: "배지혜", remove: true },
          { participantId: "xpt_t2", name: "가가77페이지 x 새벽감성 1집", remove: true },
        ],
      },
    ]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants);
    expect(plan.episodes[0].brands.map((b) => [b.participantId, b.kind])).toEqual([["xpt_t1", "remove"]]);
    expect(formatCardNewsPlan(plan).join("\n")).toContain("브랜드 배지혜(xpt_t1) 이 편에서 빼요");
    expect(await applyCardNewsSync(repo, plan)).toEqual({ episodes: 0, brands: 1 });
    expect((await repo.getCardNewsEpisode(ep.id))!.brands).toEqual([]);
    expect(hasWrites(planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants))).toBe(false);
    // 빼는 줄이 아니면 confirm이 있어야 한다.
    expect(cardNewsFileSchema.safeParse({ version: "card-news.v1", exhibitionId: "x", slug: "x", episodes: [{ no: 1, title: "a", status: "planning", brands: [{ participantId: null, name: "a" }] }] }).success).toBe(false);
  });

  it("지운 편과 관리자에서 뺀 브랜드 줄은 파일이 다시 만들지 않는다. --admin-from-file이면 만든다", async () => {
    const { repo, fair, participants } = ctx;
    const ep = await repo.upsertCardNewsEpisode(fair.id, 18, { title: "도자기", status: "making" });
    const edits = adminEditsFrom([
      // 지운 기록은 출처를 가리지 않는다(npm run card-news --delete는 cli).
      { entity: "card_news_episode", entityId: "cne_gone", source: "cli", fieldDiffs: { deleted: { before: { no: 19, title: "빈 편" }, after: null } } },
      { entity: "card_news_episode_brand", entityId: brandEntityId(ep.id, "xpt_t1"), source: "admin", fieldDiffs: { removed: { before: { confirm: "sent" }, after: null } } },
    ]);
    expect([...edits.deletedNos]).toEqual([19]);
    const f = file(fair.id, "x", [
      { no: 18, title: "도자기", status: "making", brands: [{ participantId: "xpt_t1", name: "배지혜", confirm: "sent" }] },
      { no: 19, title: "빈 편", status: "making" },
    ]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants, { adminEdits: edits });
    expect(hasWrites(plan)).toBe(false);
    expect(plan.episodes.find((e) => e.no === 19)!.deletedKept).toBe(true);
    expect(plan.episodes.find((e) => e.no === 18)!.removedKept).toEqual(["배지혜"]);
    const lines = formatCardNewsPlan(plan).join("\n");
    expect(lines).toContain("19편 빈 편: 지운 기록이 있어 다시 만들지 않아요");
    expect(lines).toContain("브랜드 배지혜: 관리자에서 뺀 줄이라 다시 넣지 않아요");
    const forced = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants, { adminEdits: edits, adminFromFile: true });
    expect(forced.episodes.map((e) => e.kind)).toEqual(["same", "create"]);
    expect(forced.episodes[0].brands.map((b) => b.kind)).toEqual(["create"]);
    void ep;
  });

  it("게시 방법(publishVia)을 파일로 적는다", async () => {
    const { repo, fair, participants } = ctx;
    await repo.upsertCardNewsEpisode(fair.id, 14, { title: "웹 예약 편", status: "ready" });
    const f = file(fair.id, "x", [{ no: 14, title: "웹 예약 편", status: "ready", publishVia: "web_schedule" }]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants);
    expect(plan.episodes[0].diffs).toEqual([{ field: "publishVia", from: null, to: "web_schedule" }]);
    await applyCardNewsSync(repo, plan);
    expect((await repo.listCardNewsEpisodes({ exhibitionId: fair.id }))[0].publishVia).toBe("web_schedule");
  });

  it("DB 시각이 비었거나 시각 미정이면 파일 시각이 들어간다", async () => {
    const { repo, fair, participants } = ctx;
    await repo.upsertCardNewsEpisode(fair.id, 1, { title: "빈 시각", status: "ready" });
    await repo.upsertCardNewsEpisode(fair.id, 2, { title: "제안", status: "planning", plannedAt: "2026-12-15T03:00:00.000Z", plannedTentative: true });
    const f = file(fair.id, "x", [
      { no: 1, title: "빈 시각", status: "ready", plannedAt: "2026-12-14T11:00:00+09:00" },
      { no: 2, title: "제안", status: "planning", plannedAt: "2026-12-15T19:00:00+09:00" },
    ]);
    const plan = planCardNewsSync(f, await repo.listCardNewsEpisodes({ exhibitionId: fair.id }), participants);
    expect(plan.episodes.map((e) => e.plannedKept)).toEqual([null, null]);
    expect(plan.episodes[0].diffs.map((d) => d.field)).toEqual(["plannedAt"]);
    expect(plan.episodes[1].diffs.map((d) => d.field)).toEqual(["plannedAt", "plannedTentative"]);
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

describe("편 지우기 판정(2026-12-22 A1)", () => {
  it("같이 지워질 것 한 줄, 올라간 편 막기, 한 번 더 확인", async () => {
    const { impactLine, deleteBlock, deleteSecondConfirm } = await import("./delete");
    expect(impactLine({ brands: 2, checks: 3, approvals: 0, previewSlides: 9 })).toBe("브랜드 줄 2개, 검사 기록 3줄, 승인 0줄, 미리보기 9장");
    expect(impactLine({ brands: 0, checks: null, approvals: null, previewSlides: 0 })).toBe("브랜드 줄 0개, 검사 기록 모름, 승인 모름, 미리보기 없음");
    expect(deleteBlock({ status: "making", postedAt: null, permalink: "https://www.instagram.com/p/x/", mediaId: null })).toBe("올라간 편이라 지울 수 없어요(게시물 주소 있음)");
    expect(deleteBlock({ status: "making", postedAt: null, permalink: null, mediaId: null })).toBeNull();
    expect(deleteSecondConfirm({ plannedAt: null }, { approvals: 1 })).toBe("승인한 기록이 있는 편이에요. 그래도 지우는지 한 번 더 확인해 주세요");
    expect(deleteSecondConfirm({ plannedAt: "2026-12-20T09:00:00Z" }, { approvals: 1 })).toContain("승인한 기록과 올릴 시각이");
    expect(deleteSecondConfirm({ plannedAt: null }, { approvals: 0 })).toBeNull();
  });
});
