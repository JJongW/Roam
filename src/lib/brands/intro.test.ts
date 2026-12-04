import { beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { planFromRepository } from "@/lib/exhibitor/service";
import { brandIntroForBooth, brandIntroFromField, isBrandSentIntro, pickBoothIntro } from "./intro";
import type { ProfileField } from "@/lib/types";

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
});

const field = (over: Partial<ProfileField>): ProfileField => ({
  id: "ex:x1:intro",
  exhibitorId: "x1",
  participantId: null,
  field: "intro",
  value: { original: "원문입니다.", display: "원문이에요.", gate: { ok: true, issues: [] } },
  sources: ["roam:booth/b1"],
  status: "collected",
  verifiedAt: "",
  actor: null,
  createdAt: "",
  updatedAt: "",
  ...over,
});

describe("brandIntroFromField", () => {
  it("게이트를 넘은 바꾼 문장만, 원문 부스를 같이 알려 준다", () => {
    expect(brandIntroFromField(field({}))).toEqual({ text: "원문이에요.", exhibitorId: "x1", sourceBoothId: "b1", source: "roam" });
    expect(brandIntroFromField(field({ status: "ai_draft" }))).toBeNull();
    expect(brandIntroFromField(field({ value: { original: "원문입니다." } }))).toBeNull();
    expect(brandIntroFromField(field({ value: { original: "a", display: "b", gate: { ok: false, issues: ["x"] } } }))).toBeNull();
    expect(brandIntroFromField(field({ status: "reviewed", value: { original: "a", display: "사람이 고친 문장이에요." } }))!.text).toBe("사람이 고친 문장이에요.");
    expect(brandIntroFromField(null)).toBeNull();
  });

  it("내보내기 전에 정돈한다 — 인스타 아이디 줄과 문장 중간 줄바꿈이 화면에 나가지 않는다(2026-11-28)", () => {
    const display = "손으로 그린 엽서를\n만들어요.\n새해 캘린더도 준비했어요 ✨\nInstagram @kibak";
    expect(brandIntroFromField(field({ value: { original: "o", display, gate: { ok: true, issues: [] } } }))!.text).toBe(
      "손으로 그린 엽서를 만들어요.\n\n새해 캘린더도 준비했어요",
    );
    expect(brandIntroFromField(field({ value: { original: "o", display: "@kibak", gate: { ok: true, issues: [] } } }))).toBeNull();
    // 사람이 고치거나 작가가 확인한 소개는 쓴 그대로.
    expect(brandIntroFromField(field({ status: "artist_confirmed", value: { original: "o", display } }))!.text).toBe(display);
  });
});

describe("brandIntroForBooth", () => {
  it("같은 브랜드면 어느 박람회 부스에서도 같은 소개를 준다", async () => {
    const repo = new MockRepository();
    const { plan } = await planFromRepository(repo);
    await repo.applyExhibitorPlan(plan);
    const graph = await repo.loadExhibitorGraph();
    // 두 박람회에 나온 브랜드 하나
    const counts = new Map<string, Set<string>>();
    for (const p of graph.participants) counts.set(p.exhibitorId, (counts.get(p.exhibitorId) ?? new Set()).add(p.exhibitionId));
    const [x] = [...counts].find(([, s]) => s.size >= 2)!;
    const booths = graph.assignments
      .filter((a) => a.role === "primary" && graph.participants.find((p) => p.id === a.participantId)?.exhibitorId === x)
      .map((a) => a.boothId);
    expect(new Set(booths).size).toBeGreaterThanOrEqual(2);
    expect(await brandIntroForBooth(repo, booths[0])).toBeNull();
    await repo.upsertProfileField({
      subject: { exhibitorId: x },
      field: "intro",
      value: { original: "공방입니다.", display: "공방이에요.", gate: { ok: true, issues: [] } },
      sources: [`roam:booth/${booths[0]}`],
      status: "collected",
      actor: "worker:brand-profile-draft",
    });
    for (const b of booths) expect((await brandIntroForBooth(repo, b))!.text).toBe("공방이에요.");
    expect(await brandIntroForBooth(repo, "nope")).toBeNull();
  });
});

describe("브랜드가 보내 준 소개 먼저(2026-12-04 Ted)", () => {
  const sent = "저희는 손으로 엽서를 만듭니다.\n새해에도 잘 부탁드립니다!";
  const sentField = field({
    status: "artist_confirmed",
    value: { original: sent, display: sent },
    sources: ["brand-sent:instagram-dm/newyear-store-2026/도니조아/소개.md"],
  });

  it("artist_confirmed + brand-sent 출처면 쓴 그대로 brand_sent로 낸다(합니다체도 고치지 않는다)", () => {
    expect(isBrandSentIntro(sentField)).toBe(true);
    expect(brandIntroFromField(sentField)).toMatchObject({ text: sent, source: "brand_sent" });
  });

  it("출처 머리가 없으면 작가 확인이어도 Roam 소개다", () => {
    expect(isBrandSentIntro(field({ status: "artist_confirmed" }))).toBe(false);
    expect(brandIntroFromField(field({ status: "artist_confirmed" }))!.source).toBe("roam");
  });

  it("brand-sent 출처라도 상태가 사람 확인이 아니면(ai_draft 등) 보낸 소개로 치지 않는다", () => {
    expect(isBrandSentIntro({ ...sentField, status: "collected" })).toBe(false);
  });

  it("pickBoothIntro: 보낸 소개 > Roam 소개 > 저작 요약 > 원문", () => {
    const about = { quote: "요약", fallback: "원문" };
    expect(pickBoothIntro({ text: "보낸 글", source: "brand_sent" }, about)).toEqual({ text: "보낸 글", source: "brand_sent" });
    expect(pickBoothIntro({ text: "로미 글", source: "roam" }, about)).toEqual({ text: "로미 글", source: "brand" });
    expect(pickBoothIntro(null, about)).toEqual({ text: "요약", source: "summary" });
    expect(pickBoothIntro(null, { fallback: "원문" })).toEqual({ text: "원문", source: "original" });
    expect(pickBoothIntro(undefined, {})).toEqual({});
  });
});
