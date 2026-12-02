import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleWebhook, type HandleDeps, type IgWebhookPayload } from "./handle";
import { readFileSync } from "node:fs";
import { DM_RULES, captionMatches, loadDmRules, matchRule, normalizeCaption, normalizeForMatch, type DmRule } from "./rules";
import { createCaptionCache } from "./caption";
import generated from "./dm-rules.generated.json";
import { readPinned, sha256 } from "../../../scripts/tokens-sync.mjs";
import { verifyMetaSignature } from "./signature";

const RULES: DmRule[] = [
  { id: "map", keywords: ["지도"], mediaIds: ["m1"], message: "링크", publicReply: "DM 보냈어요" },
  { id: "only-post", keywords: ["테마"], mediaIds: ["m2"], message: "테마 링크" },
];

const payload = (...comments: Array<{ id: string; text: string; from?: string; media?: string }>): IgWebhookPayload => ({
  object: "instagram",
  entry: [
    {
      id: "me",
      changes: comments.map((c) => ({
        field: "comments",
        value: { id: c.id, text: c.text, from: { id: c.from ?? "u1", username: "u" }, media: { id: c.media ?? "m1" } },
      })),
    },
  ],
});

function deps(over: Partial<HandleDeps> = {}) {
  const claimed = new Set<string>();
  return {
    igUserId: "me",
    rules: RULES,
    claim: vi.fn(async (c: { commentId: string }) => (claimed.has(c.commentId) ? false : (claimed.add(c.commentId), true))),
    sendPrivateReply: vi.fn(async () => {}),
    replyToComment: vi.fn(async () => {}),
    markResult: vi.fn(async () => {}),
    getCaption: vi.fn(async (): Promise<string> => ""),
    ...over,
  } satisfies HandleDeps;
}

describe("matchRule", () => {
  it("공백·문장부호를 무시하고 부분 일치한다", async () => {
    expect(normalizeForMatch(" 지 도! ")).toBe("지도");
    expect((await matchRule("지도 주세요🙏", "m1", RULES))?.id).toBe("map");
    expect(await matchRule("감사합니다", "m1", RULES)).toBeNull();
  });
  it("mediaIds가 있으면 그 게시물에서만 반응한다", async () => {
    expect(await matchRule("테마", "m1", RULES)).toBeNull();
    expect((await matchRule("테마", "m2", RULES))?.id).toBe("only-post");
    expect(await matchRule("지도", "m2", RULES)).toBeNull();
    expect(await matchRule("지도", undefined, RULES)).toBeNull();
  });
  it("같은 키워드라도 게시물마다 다른 규칙이 잡힌다", async () => {
    const two: DmRule[] = [
      { id: "a", keywords: ["지도"], mediaIds: ["1"], message: "A" },
      { id: "b", keywords: ["지도"], mediaIds: ["2"], message: "B" },
    ];
    expect((await matchRule("지도", "1", two))?.id).toBe("a");
    expect((await matchRule("지도", "2", two))?.id).toBe("b");
    expect(await matchRule("지도", "3", two)).toBeNull();
  });
});

describe("loadDmRules", () => {
  const rule = { id: "r", keywords: ["지도"], mediaIds: ["1"], message: "링크", publicReply: "DM 보냈어요", note: "메모" };
  const doc = (...rules: unknown[]) => ({ version: "comment-dm-rules.v1", rules });
  it("mediaIds가 비었거나 없는 규칙은 건너뛴다(꺼진 규칙)", () => {
    const noMedia: Record<string, unknown> = { ...rule };
    delete noMedia.mediaIds;
    expect(loadDmRules(doc(rule, { ...rule, id: "empty", mediaIds: [] }, { ...noMedia, id: "none" })).map((r) => r.id)).toEqual(["r"]);
  });
  it("모양이 틀린 규칙과 다른 버전은 버리고, note 같은 사람용 칸은 남기지 않는다", () => {
    expect(loadDmRules(doc({ ...rule, keywords: [] }, { ...rule, message: " " }))).toEqual([]);
    expect(loadDmRules({ ...doc(rule), version: "comment-dm-rules.v2" })).toEqual([]);
    expect(loadDmRules(doc(rule))[0]).toEqual({ id: "r", keywords: ["지도"], mediaIds: ["1"], message: "링크", publicReply: "DM 보냈어요" });
  });
  it("운영 규칙에는 모든 게시물에 반응하는 규칙이 없다", async () => {
    for (const r of DM_RULES) expect(r.mediaIds.length + (r.captionIncludes?.length ?? 0)).toBeGreaterThan(0);
    for (const r of DM_RULES) if (r.captionIncludes) expect(r.captionIncludes.length).toBeGreaterThanOrEqual(2);
    expect(await matchRule("지도 주세요", "아무-게시물")).toBeNull();
    expect(await matchRule("지도 주세요", "아무-게시물", DM_RULES, async () => "다른 행사 소개예요. 지도에서 찾아보세요")).toBeNull();
  });
  it("운영 규칙: 새해 준비상점 캡션이면 미디어 ID를 몰라도 켜진다(4편 이후)", async () => {
    expect((await matchRule("지도", "모르는-4편", DM_RULES, async () => NEWYEAR_CAPTION))?.id).toBe("newyear-store-2026-map");
  });
  it("captionIncludes가 있으면 mediaIds가 비어도 켠다. 하나뿐이거나 빈 글이면 건너뛴다", () => {
    const cap = { ...rule, id: "cap", mediaIds: [], captionIncludes: ["새해 준비상점", '"지도"'] };
    expect(loadDmRules(doc(cap)).map((r) => r.id)).toEqual(["cap"]);
    expect(loadDmRules(doc(cap))[0].captionIncludes).toEqual(["새해 준비상점", '"지도"']);
    expect(loadDmRules(doc({ ...cap, captionIncludes: ['"지도"'] }))).toEqual([]);
    expect(loadDmRules(doc({ ...cap, captionIncludes: ["새해 준비상점", " "] }))).toEqual([]);
    expect(loadDmRules(doc({ ...cap, captionIncludes: [] }))).toEqual([]);
  });
});

// 새해 준비상점 3~9편 캡션 모양(외장 디스크 caption.txt에서 뽑은 줄).
const NEWYEAR_CAPTION = [
  "새해 준비상점 새해 문구전에서",
  "...",
  "Roam 지도에 나와 있어요.",
  "",
  '댓글에 "지도"라고 남겨 주시면',
  "새해 준비상점 지도 링크를",
].join("\n");
const CAPTION_RULES: DmRule[] = [
  { id: "newyear", keywords: ["지도"], mediaIds: ["old1"], captionIncludes: ["새해 준비상점", '"지도"'], message: "새해 링크" },
];

describe("captionIncludes", () => {
  it("캡션 정규화는 문장부호를 남기고 둥근 따옴표, 줄바꿈만 맞춘다", () => {
    expect(normalizeCaption("댓글에 \u201C지도\u201D라고\n새해  준비상점")).toBe('댓글에 "지도"라고 새해 준비상점');
    expect(captionMatches("새해\n준비상점 댓글에 \u201C지도\u201D", ["새해 준비상점", '"지도"'])).toBe(true);
    // 따옴표 없는 "지도"는 안내가 아니다.
    expect(captionMatches("새해 준비상점 부스는 지도에서 찾아요", ["새해 준비상점", '"지도"'])).toBe(false);
  });
  it("mediaIds로 켜진 게시물은 캡션을 읽지 않는다", async () => {
    const getCaption = vi.fn(async () => NEWYEAR_CAPTION);
    expect((await matchRule("지도", "old1", CAPTION_RULES, getCaption))?.id).toBe("newyear");
    expect(getCaption).not.toHaveBeenCalled();
  });
  it("키워드가 없는 댓글은 캡션을 읽지 않는다", async () => {
    const getCaption = vi.fn(async () => NEWYEAR_CAPTION);
    expect(await matchRule("예뻐요", "new4", CAPTION_RULES, getCaption)).toBeNull();
    expect(getCaption).not.toHaveBeenCalled();
  });
});

describe("createCaptionCache", () => {
  it("같은 게시물은 TTL 안에 한 번만 읽고, 동시 요청도 한 번이다", async () => {
    let t = 0;
    const fetchCaption = vi.fn(async (id: string) => `캡션 ${id}`);
    const get = createCaptionCache(fetchCaption, { ttlMs: 1000, now: () => t });
    await Promise.all([get("a"), get("a")]);
    expect(await get("a")).toBe("캡션 a");
    expect(fetchCaption).toHaveBeenCalledTimes(1);
    t = 1001;
    await get("a");
    expect(fetchCaption).toHaveBeenCalledTimes(2);
  });
  it("실패는 담지 않아 다음에 다시 읽는다", async () => {
    const fetchCaption = vi.fn<(id: string) => Promise<string>>().mockRejectedValueOnce(new Error("500")).mockResolvedValue("ok");
    const get = createCaptionCache(fetchCaption);
    await expect(get("a")).rejects.toThrow("500");
    expect(await get("a")).toBe("ok");
    expect(fetchCaption).toHaveBeenCalledTimes(2);
  });
  it("max를 넘으면 오래된 것부터 버린다", async () => {
    const fetchCaption = vi.fn(async (id: string) => id);
    const get = createCaptionCache(fetchCaption, { max: 2 });
    await get("a");
    await get("b");
    await get("c");
    await get("a");
    expect(fetchCaption).toHaveBeenCalledTimes(4);
  });
});

describe("DM 규칙 사본은 Roam-design 고정 커밋 그대로다", () => {
  const source = JSON.parse(readFileSync("src/lib/instagram/dm-rules.source.json", "utf8")) as {
    repo: string;
    commit: string;
    from: string;
    to: string;
    sha256: string;
  };
  it("커밋은 40자리 해시이고 sha256이 맞다", () => {
    expect(source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(sha256(readFileSync(source.to)), "dm-rules.generated.json을 손으로 고쳤거나 sync를 안 돌렸어요. npm run dm-rules:sync").toBe(source.sha256);
    expect((generated as { version: string }).version).toBe("comment-dm-rules.v1");
  });
  const upstreamReadable = readPinned(source.repo, source.commit, source.from) !== null;
  it.skipIf(!upstreamReadable)("Roam-design 원본과 바이트까지 같다", () => {
    const upstream = readPinned(source.repo, source.commit, source.from) as Buffer;
    expect(Buffer.compare(readFileSync(source.to), upstream)).toBe(0);
  });
});

describe("verifyMetaSignature", () => {
  const body = '{"object":"instagram"}';
  const sig = "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
  it("맞는 서명만 통과시킨다", () => {
    expect(verifyMetaSignature(body, sig, "secret")).toBe(true);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body + " ", sig, "secret")).toBe(false);
    expect(verifyMetaSignature(body, null, "secret")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=zz", "secret")).toBe(false);
  });
});

describe("handleWebhook", () => {
  it("키워드 댓글에 DM과 공개 답글을 보낸다", async () => {
    const d = deps();
    const out = await handleWebhook(payload({ id: "c1", text: "지도요" }), d);
    expect(out).toEqual([{ commentId: "c1", result: "sent", ruleId: "map", publicReplyError: undefined }]);
    expect(d.sendPrivateReply).toHaveBeenCalledWith("c1", "링크");
    expect(d.replyToComment).toHaveBeenCalledWith("c1", "DM 보냈어요");
    expect(d.markResult).toHaveBeenCalledWith("c1", "sent");
  });

  it("내 계정 댓글과 키워드 없는 댓글은 건너뛴다", async () => {
    const d = deps();
    const out = await handleWebhook(payload({ id: "c1", text: "지도", from: "me" }, { id: "c2", text: "예뻐요" }), d);
    expect(out.map((o) => o.result === "skipped" && o.reason)).toEqual(["own", "no-match"]);
    expect(d.sendPrivateReply).not.toHaveBeenCalled();
  });

  it("같은 댓글이 다시 오면 DM을 두 번 보내지 않는다", async () => {
    const d = deps();
    await handleWebhook(payload({ id: "c1", text: "지도" }), d);
    const again = await handleWebhook(payload({ id: "c1", text: "지도" }), d);
    expect(again[0]).toMatchObject({ result: "skipped", reason: "duplicate" });
    expect(d.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("DM이 실패하면 failed로 남기고 공개 답글은 달지 않는다", async () => {
    const d = deps({ sendPrivateReply: vi.fn(async () => { throw new Error("7일 지남"); }) });
    const out = await handleWebhook(payload({ id: "c1", text: "지도" }), d);
    expect(out[0]).toMatchObject({ result: "failed", error: "7일 지남" });
    expect(d.markResult).toHaveBeenCalledWith("c1", "failed", "7일 지남");
    expect(d.replyToComment).not.toHaveBeenCalled();
  });

  it("공개 답글이 실패해도 DM은 sent로 둔다", async () => {
    const d = deps({ replyToComment: vi.fn(async () => { throw new Error("rate"); }) });
    const out = await handleWebhook(payload({ id: "c1", text: "지도" }), d);
    expect(out[0]).toMatchObject({ result: "sent", publicReplyError: "rate" });
  });

  it("캡션에 행사 이름과 \"지도\" 안내가 있는 게시물이면 보낸다(4편처럼 mediaIds에 없어도)", async () => {
    const d = deps({ rules: CAPTION_RULES, getCaption: vi.fn(async () => NEWYEAR_CAPTION) });
    const out = await handleWebhook(payload({ id: "c4", text: "지도", media: "new4" }), d);
    expect(out).toEqual([{ commentId: "c4", result: "sent", ruleId: "newyear", publicReplyError: undefined }]);
    expect(d.getCaption).toHaveBeenCalledWith("new4");
    expect(d.sendPrivateReply).toHaveBeenCalledWith("c4", "새해 링크");
  });

  it("행사 이름이 없는 캡션이면 보내지 않는다", async () => {
    const d = deps({ rules: CAPTION_RULES, getCaption: vi.fn(async () => '다른 페어 소개예요.\n댓글에 "지도"라고 남겨 주세요') });
    const out = await handleWebhook(payload({ id: "c5", text: "지도", media: "other" }), d);
    expect(out).toEqual([{ commentId: "c5", result: "skipped", reason: "no-match" }]);
    expect(d.claim).not.toHaveBeenCalled();
    expect(d.sendPrivateReply).not.toHaveBeenCalled();
  });

  it("캡션 조회가 실패하면 보내지 않고 이유와 미디어 ID만 남긴다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = deps({ rules: CAPTION_RULES, getCaption: vi.fn(async () => { throw new Error("Instagram API 500: down (code 2)"); }) });
    const out = await handleWebhook(payload({ id: "c6", text: "지도 주세요", media: "new5" }), d);
    expect(out).toEqual([{ commentId: "c6", result: "skipped", reason: "caption-error" }]);
    expect(d.claim).not.toHaveBeenCalled();
    expect(d.sendPrivateReply).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][0]);
    expect(line).toContain("media=new5");
    expect(line).toContain("Instagram API 500");
    expect(line).not.toContain("지도 주세요");
    warn.mockRestore();
  });

  it("mediaIds로 켜진 게시물은 지금처럼 보낸다", async () => {
    const d = deps({ rules: CAPTION_RULES, getCaption: vi.fn(async () => { throw new Error("부르면 안 됨"); }) });
    const out = await handleWebhook(payload({ id: "c1", text: "지도", media: "old1" }), d);
    expect(out[0]).toMatchObject({ result: "sent", ruleId: "newyear" });
    expect(d.getCaption).not.toHaveBeenCalled();
  });

  it("comments가 아닌 필드는 무시한다", async () => {
    const d = deps();
    const out = await handleWebhook({ entry: [{ id: "me", changes: [{ field: "mentions", value: { id: "x", text: "지도" } }] }] }, d);
    expect(out).toEqual([]);
  });
});
