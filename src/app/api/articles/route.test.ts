import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ admin: true }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return {
    ...mod,
    requireAdmin: async () => (auth.admin ? null : mod.fail("UNAUTHORIZED", "운영자 인증이 필요해요")),
    getAdminActor: async () => "ted@example.com",
  };
});

import { getRepository } from "@/lib/repositories";
import type { ArticleInput } from "@/lib/types";
import { GET as LIST } from "./route";
import { GET as ONE } from "./[id]/route";
import { POST as DECIDE } from "../admin/articles/[id]/decision/route";
import { POST as SLACK } from "../slack/interactions/route";

const input: ArticleInput = {
  kind: "brand_intro",
  title: "새해 준비상점에서 만나는 하치",
  excerpt: "하치는 새해 준비상점에 참가하는 브랜드예요.",
  hero: { path: "/articles/hachi_1.webp", alt: "하치 사진 1", credit: "사진 하치", scope: "작가가 보낸 사진", sourceId: "photo:1", permissionId: "perm:1" },
  body: [{ type: "text", text: "하치는 새해 준비상점에 참가하는 브랜드예요.", sourceIds: ["pt:1"] }],
  sources: [
    { id: "pt:1", kind: "participation", label: "참가 사실", origin: ["roam:participant/1", "https://example.org/a"], text: "하치" },
    { id: "photo:1", kind: "photo", label: "하치 대표 사진", origin: [], text: "/articles/hachi_1.webp | 작가가 보낸 사진" },
    { id: "perm:1", kind: "permission", label: "하치 사진 허락", origin: ["roam:permission/1"], text: "하치, 사진 허락: sent-photo" },
  ],
  gate: { ok: true, writer: "template", issues: [], rejectedAttempts: [], checkedAt: "2026-11-19T00:30:00Z" },
  subjectKey: "brand:ex_hachi",
  exhibitorIds: ["ex_hachi"],
  exhibitionIds: ["exh_ny"],
  generatedFor: "2026-11-19",
};

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

let id: string;
beforeEach(async () => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  auth.admin = true;
  const repo = await getRepository();
  // 공개 아티클은 서비스에 올린 행사(0101)를 다룬 것만 나간다. 글이 다루는 행사(exh_ny)를 만들어 올려 둔다.
  const fair = await repo.createExhibition({ slug: "ny", name: "새해 준비상점", venue: "코엑스", description: "", startDate: "2026-12-11", endDate: "2026-12-14", mapWidth: 1000, mapHeight: 700, tips: {} });
  await repo.setExhibitionPublished(fair.id, true, "test");
  id = (await repo.createArticle(input))!.id;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("서비스에 안 올린 행사를 다룬 글(0101, Ted 12-09)", () => {
  it("다룬 행사를 내리면 승인된 글도 목록과 한 편 조회에서 사라지고, 다시 올리면 나온다", async () => {
    const repo = await getRepository();
    await repo.decideArticle(id, { status: "approved", actor: "ted@example.com" });
    expect((await (await LIST(new Request("http://localhost/api/articles"))).json()).data.articles).toHaveLength(1);
    await repo.setExhibitionPublished("exh_ny", false, "test");
    expect((await (await LIST(new Request("http://localhost/api/articles"))).json()).data.articles).toEqual([]);
    expect((await ONE(new Request("http://localhost/x"), ctx(id))).status).toBe(404);
    await repo.setExhibitionPublished("exh_ny", true, "test");
    expect((await ONE(new Request("http://localhost/x"), ctx(id))).status).toBe(200);
  });
});

describe("공개 API — 승인된 것만", () => {
  it("draft는 목록에도 한 편 조회에도 나오지 않는다", async () => {
    expect((await (await LIST(new Request("http://localhost/api/articles"))).json()).data.articles).toEqual([]);
    expect((await ONE(new Request("http://localhost/x"), ctx(id))).status).toBe(404);
  });

  it("승인하면 나오고, 브랜드로 거를 수 있다", async () => {
    expect((await DECIDE(post({ action: "approve" }), ctx(id))).status).toBe(200);
    const list = (await (await LIST(new Request("http://localhost/api/articles?exhibitorId=ex_hachi"))).json()).data.articles;
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty("gate");
    expect(list[0].sources[0].origin).toEqual(["https://example.org/a"]);
    // 사진은 경로, 대체 글, 표기만 나가고 허락 기록은 나가지 않는다.
    expect(list[0].hero).toEqual({ path: "/articles/hachi_1.webp", alt: "하치 사진 1", credit: "사진 하치" });
    expect(list[0].sources.map((x: { kind: string }) => x.kind)).not.toContain("permission");
    expect(JSON.stringify(list[0])).not.toContain("sent-photo");
    expect((await (await LIST(new Request("http://localhost/api/articles?exhibitorId=other"))).json()).data.articles).toEqual([]);
    expect((await ONE(new Request("http://localhost/x"), ctx(id))).status).toBe(200);
  });
});

describe("앱이 읽는 모양(UI 17, 11-20)", () => {
  it("photos는 맨 위 사진 넘김이고 허락 받은 사진만, exhibitorIds로 여러 브랜드를 한 번에 거른다", async () => {
    await DECIDE(post({ action: "approve" }), ctx(id));
    const list = (await (await LIST(new Request("http://localhost/api/articles?exhibitorIds=other,ex_hachi"))).json()).data.articles;
    expect(list).toHaveLength(1);
    expect(list[0].photos).toEqual([{ path: "/articles/hachi_1.webp", alt: "하치 사진 1", credit: "사진 하치" }]);
    expect((await (await LIST(new Request("http://localhost/api/articles?exhibitorIds=a,b"))).json()).data.articles).toEqual([]);
    const tooMany = Array.from({ length: 51 }, (_, i) => `e${i}`).join(",");
    expect((await LIST(new Request(`http://localhost/api/articles?exhibitorIds=${tooMany}`))).status).toBe(400);
  });

  it("허락 기록이 글 안에 없는 사진만 남은 글은 승인돼도 나가지 않는다", async () => {
    const repo = await getRepository();
    const noPerm = (await repo.createArticle({
      ...input,
      subjectKey: "brand:ex_noperm",
      exhibitorIds: ["ex_noperm"],
      sources: input.sources.filter((s) => s.kind !== "permission"),
    }))!;
    await DECIDE(post({ action: "approve" }), ctx(noPerm.id));
    expect((await (await LIST(new Request("http://localhost/api/articles?exhibitorId=ex_noperm"))).json()).data.articles).toEqual([]);
    expect((await ONE(new Request("http://localhost/x"), ctx(noPerm.id))).status).toBe(404);
  });

  it("모음 글: 브랜드 카드마다 사진 넘김과 부스 id, Roam 한 줄이 나가고 허락 없는 카드는 빠진다", async () => {
    const repo = await getRepository();
    const ph = (n: number, perm = "perm:1") => ({ ...input.hero, path: `/articles/b_${n}.webp`, permissionId: perm });
    const r = (await repo.createArticle({
      ...input,
      kind: "fair_roundup",
      subjectKey: "fair:exh_ny",
      hero: ph(2),
      body: [
        { type: "text", text: "새해 준비상점이 열려요.", sourceIds: ["pt:1"] },
        { type: "brand-card", exhibitorId: "ex_a", name: "가", boothCode: "A1", boothId: "booth_a", items: ["컵"], photo: ph(1), photos: [ph(1), ph(2)], note: "확인된 품목은 컵이에요.", sourceIds: ["pt:1"] },
        { type: "quote", text: "하치", sourceId: "pt:1", attribution: "가 공식 소개 원문에서" },
        { type: "brand-card", exhibitorId: "ex_b", name: "나", photo: ph(3, "perm:missing"), sourceIds: ["pt:1"] },
      ],
    }))!;
    await DECIDE(post({ action: "approve" }), ctx(r.id));
    const one = (await (await ONE(new Request("http://localhost/x"), ctx(r.id))).json()).data.article;
    const cards = one.body.filter((b: { type: string }) => b.type === "brand-card");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ exhibitorId: "ex_a", boothId: "booth_a", note: "확인된 품목은 컵이에요." });
    expect(cards[0].photos.map((p: { path: string }) => p.path)).toEqual(["/articles/b_1.webp", "/articles/b_2.webp"]);
    expect(JSON.stringify(cards[0])).not.toContain("permissionId");
    // 맨 위 사진 넘김은 브랜드마다 첫 장.
    expect(one.photos.map((p: { path: string }) => p.path)).toEqual(["/articles/b_1.webp"]);
  });
});

describe("관리자 결정 API", () => {
  it("운영자가 아니면 401", async () => {
    auth.admin = false;
    expect((await DECIDE(post({ action: "approve" }), ctx(id))).status).toBe(401);
  });
  it("이미 결정된 글은 409, 없는 글은 404, 모르는 결정은 400", async () => {
    expect((await DECIDE(post({ action: "reject", reason: "사진 허락 전" }), ctx(id))).status).toBe(200);
    expect((await DECIDE(post({ action: "approve" }), ctx(id))).status).toBe(409);
    expect((await DECIDE(post({ action: "approve" }), ctx("nope"))).status).toBe(404);
    expect((await DECIDE(post({ action: "publish" }), ctx(id))).status).toBe(400);
    const repo = await getRepository();
    expect(await repo.getArticle(id)).toMatchObject({ status: "rejected", rejectReason: "사진 허락 전", decidedBy: "ted@example.com" });
  });
});

describe("슬랙 인터랙션", () => {
  const SECRET = "slack-signing";
  function slackReq(payload: unknown, opts: { secret?: string; ts?: number } = {}) {
    const body = "payload=" + encodeURIComponent(JSON.stringify(payload));
    const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
    const sig = "v0=" + createHmac("sha256", opts.secret ?? SECRET).update(`v0:${ts}:${body}`).digest("hex");
    return new Request("http://localhost/api/slack/interactions", {
      method: "POST",
      body,
      headers: { "content-type": "application/x-www-form-urlencoded", "x-slack-request-timestamp": ts, "x-slack-signature": sig },
    });
  }
  const click = (user: string, action = "article_approve") => ({
    type: "block_actions",
    user: { id: user },
    actions: [{ action_id: action, value: id }],
    response_url: "https://hooks.slack.com/actions/T/1/x",
  });

  it("서명 비밀값이 없으면 꺼져 있다(404)", async () => {
    vi.stubEnv("SLACK_SIGNING_SECRET", "");
    expect((await SLACK(slackReq(click("U1")))).status).toBe(404);
  });

  it("서명이 틀리면 401이고 아무것도 바뀌지 않는다", async () => {
    vi.stubEnv("SLACK_SIGNING_SECRET", SECRET);
    vi.stubEnv("SLACK_APPROVER_USER_IDS", "U1");
    expect((await SLACK(slackReq(click("U1"), { secret: "wrong" }))).status).toBe(401);
    expect((await (await getRepository()).getArticle(id))!.status).toBe("draft");
  });

  it("허용된 사람이 아니면 결정하지 않는다", async () => {
    vi.stubEnv("SLACK_SIGNING_SECRET", SECRET);
    vi.stubEnv("SLACK_APPROVER_USER_IDS", "U1");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(String(init.body)), new Response("ok")));
    expect((await SLACK(slackReq(click("U2")))).status).toBe(200);
    expect((await (await getRepository()).getArticle(id))!.status).toBe("draft");
    expect(sent[0]).toContain("결정할 수 있는 사람이 아니에요");
  });

  it("허용된 사람이 누르면 승인되고 슬랙에 알린다", async () => {
    vi.stubEnv("SLACK_SIGNING_SECRET", SECRET);
    vi.stubEnv("SLACK_APPROVER_USER_IDS", "U9, U1");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(String(init.body)), new Response("ok")));
    expect((await SLACK(slackReq(click("U1")))).status).toBe(200);
    expect(await (await getRepository()).getArticle(id)).toMatchObject({ status: "approved", decidedBy: "slack:U1" });
    expect(sent[0]).toContain("승인했어요");
  });

  describe("새 워크스페이스 봇(2026-12-02)", () => {
    const BEAVER = "beaver-signing";
    const ack = (user: string, extra: Record<string, unknown> = {}) => ({
      type: "block_actions",
      user: { id: user },
      actions: [{ action_id: "slack_ack", value: "ack" }],
      response_url: "https://hooks.slack.com/actions/T/2/y",
      message: {
        text: "어드민 할 일 1건",
        blocks: [
          { type: "section", text: { type: "mrkdwn", text: "어드민 할 일 1건" } },
          { type: "actions", block_id: "ack", elements: [{ type: "button", action_id: "slack_ack", value: "ack" }] },
        ],
      },
      ...extra,
    });

    it("비밀값이 점검비버 것 하나뿐이어도 켜지고, 옛 비밀값 없이도 아티클 승인이 된다", async () => {
      vi.stubEnv("SLACK_SIGNING_SECRET", "");
      vi.stubEnv("SLACK_BEAVER_SIGNING_SECRET", BEAVER);
      vi.stubEnv("SLACK_APPROVER_USER_IDS", "U1");
      const sent: string[] = [];
      vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(String(init.body)), new Response("ok")));
      expect((await SLACK(slackReq(click("U1"), { secret: BEAVER }))).status).toBe(200);
      expect(await (await getRepository()).getArticle(id)).toMatchObject({ status: "approved", decidedBy: "slack:U1" });
      expect(sent[0]).toContain("승인했어요");
    });

    it("옛 비밀값과 새 비밀값이 같이 있어도 각자 통과하고, 둘 다 아니면 401", async () => {
      vi.stubEnv("SLACK_SIGNING_SECRET", SECRET);
      vi.stubEnv("SLACK_BEAVER_SIGNING_SECRET", BEAVER);
      vi.stubEnv("SLACK_TOKKI_SIGNING_SECRET", "tokki-signing");
      vi.stubEnv("SLACK_APPROVER_USER_IDS", "U1");
      vi.stubGlobal("fetch", async () => new Response("ok"));
      expect((await SLACK(slackReq(click("U2"), { secret: SECRET }))).status).toBe(200);
      expect((await SLACK(slackReq(click("U2"), { secret: BEAVER }))).status).toBe(200);
      expect((await SLACK(slackReq(click("U2"), { secret: "wrong" }))).status).toBe(401);
    });

    it("확인했어요를 누르면 버튼 줄을 빼고 누가 언제 확인했는지로 메시지를 바꾼다", async () => {
      vi.stubEnv("SLACK_BEAVER_SIGNING_SECRET", BEAVER);
      const sent: { url: string; body: Record<string, unknown> }[] = [];
      vi.stubGlobal("fetch", async (u: string, init: RequestInit) => (sent.push({ url: u, body: JSON.parse(String(init.body)) }), new Response("ok")));
      expect((await SLACK(slackReq(ack("U7"), { secret: BEAVER }))).status).toBe(200);
      expect(sent).toHaveLength(1);
      expect(sent[0].url).toBe("https://hooks.slack.com/actions/T/2/y");
      expect(sent[0].body.replace_original).toBe(true);
      const blocks = sent[0].body.blocks as { type: string; elements?: { text?: string }[] }[];
      expect(blocks.some((b) => b.type === "actions")).toBe(false);
      expect(blocks.at(-1)!.elements![0].text).toMatch(/^확인함\(<@U7>, \d+월 \d+일 \d\d:\d\d\)$/);
    });

    it("버튼이 그 앱에 허락된 것이 아니면 아무것도 하지 않는다", async () => {
      // 옛 앱은 확인했어요 처리기가 없다. 점검비버 서명으로 온 아티클 버튼과 달리 옛 앱의 ack는 무시한다.
      vi.stubEnv("SLACK_SIGNING_SECRET", SECRET);
      const sent: string[] = [];
      vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(String(init.body)), new Response("ok")));
      expect((await SLACK(slackReq(ack("U7"), { secret: SECRET }))).status).toBe(200);
      expect(sent).toHaveLength(0);
    });

    describe("아티클 되돌리기(12-02)", () => {
      const msgFor = (articleId: string) => ({
        text: "아티클 초안",
        blocks: [
          { type: "section", text: { type: "mrkdwn", text: "아티클 초안" } },
          {
            type: "actions",
            block_id: `article:${articleId}`,
            elements: [
              { type: "button", action_id: "article_approve", value: articleId },
              { type: "button", action_id: "article_reject", value: articleId },
            ],
          },
        ],
      });
      const pressArticle = (action: string, message: unknown) => ({ ...click("U1", action), message });

      it("점검비버: 반려 → 되돌리기를 route로 지나면 draft로 돌아오고 버튼이 되살아난다", async () => {
        vi.stubEnv("SLACK_BEAVER_SIGNING_SECRET", BEAVER);
        vi.stubEnv("SLACK_APPROVER_USER_IDS", "U1");
        const sent: { blocks: { type: string; elements?: { action_id?: string }[] }[]; replace_original: boolean }[] = [];
        vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), new Response("ok")));
        expect((await SLACK(slackReq(pressArticle("article_reject", msgFor(id)), { secret: BEAVER }))).status).toBe(200);
        expect((await (await getRepository()).getArticle(id))?.status).toBe("rejected");
        expect(sent[0].replace_original).toBe(true);
        expect(sent[0].blocks.find((b) => b.type === "actions")!.elements!.map((e) => e.action_id)).toEqual(["article_undo"]);
        expect((await SLACK(slackReq(pressArticle("article_undo", sent[0]), { secret: BEAVER }))).status).toBe(200);
        expect((await (await getRepository()).getArticle(id))?.status).toBe("draft");
        expect(sent[1].blocks.find((b) => b.type === "actions")!.elements!.map((e) => e.action_id)).toEqual(["article_approve", "article_reject"]);
      });

      it("옛 앱에서도 되돌리기가 돈다", async () => {
        vi.stubEnv("SLACK_SIGNING_SECRET", SECRET);
        vi.stubEnv("SLACK_APPROVER_USER_IDS", "U1");
        vi.stubGlobal("fetch", async () => new Response("ok"));
        await (await getRepository()).decideArticle(id, { status: "rejected", actor: "slack:U1" });
        expect((await SLACK(slackReq(pressArticle("article_undo", msgFor(id))))).status).toBe(200);
        expect((await (await getRepository()).getArticle(id))?.status).toBe("draft");
      });

      it("다른 앱(달력토끼)에서 온 되돌리기는 처리하지 않는다", async () => {
        vi.stubEnv("SLACK_TOKKI_SIGNING_SECRET", "tokki-signing");
        vi.stubEnv("SLACK_APPROVER_USER_IDS", "U1");
        await (await getRepository()).decideArticle(id, { status: "rejected", actor: "slack:U1" });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const sent: string[] = [];
        vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(String(init.body)), new Response("ok")));
        expect((await SLACK(slackReq(pressArticle("article_undo", msgFor(id)), { secret: "tokki-signing" }))).status).toBe(200);
        expect(sent).toHaveLength(0);
        expect((await (await getRepository()).getArticle(id))?.status).toBe("rejected");
        expect(warn).toHaveBeenCalledWith("[slack] 처리기를 못 찾음", expect.objectContaining({ app: "tokki", actionIds: ["article_undo"] }));
        warn.mockRestore();
      });
    });

    describe("달력토끼 할 일 버튼", () => {
      const TOKKI = "tokki-signing";
      async function newTask() {
        const repo = await getRepository();
        const [t] = await repo.createOpsTasks([{ title: "배치도 확인", dueOn: "2026-12-31", source: "manual" }]);
        return { repo, t };
      }
      const press = (action: string, value: string, message: unknown) => ({
        type: "block_actions",
        api_app_id: "A_TOKKI",
        user: { id: "UTED" },
        actions: [{ action_id: action, block_id: "x", value }],
        response_url: "https://hooks.slack.com/actions/T/3/z",
        message,
      });

      it("다 했어요 → 되돌리기를 route로 지나면 할 일이 다시 열리고 버튼이 돌아온다", async () => {
        vi.stubEnv("SLACK_TOKKI_SIGNING_SECRET", TOKKI);
        vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
        const { repo, t } = await newTask();
        const value = JSON.stringify({ id: t.id, h: "- 배치도 확인" });
        const message = {
          text: "오늘 할 일 1건",
          blocks: [
            { type: "section", block_id: `tokki_line:${t.id}`, text: { type: "mrkdwn", text: "- 배치도 확인, 12/31까지" } },
            { type: "actions", block_id: `tokki_act:${t.id}`, elements: [{ type: "button", action_id: "tokki_done", value }, { type: "button", action_id: "tokki_tomorrow", value }] },
          ],
        };
        const sent: Record<string, unknown>[] = [];
        vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), new Response("ok")));
        expect((await SLACK(slackReq(press("tokki_done", value, message), { secret: TOKKI }))).status).toBe(200);
        expect((await repo.getOpsTask(t.id))?.status).toBe("done");
        const doneMsg = sent[0] as { blocks: { type: string; elements?: { action_id: string }[] }[] };
        expect(doneMsg.blocks.find((b) => b.type === "actions")!.elements!.map((e) => e.action_id)).toEqual(["tokki_undo"]);
        expect((await SLACK(slackReq(press("tokki_undo", value, doneMsg), { secret: TOKKI }))).status).toBe(200);
        expect((await repo.getOpsTask(t.id))?.status).toBe("open");
        const back = sent[1] as { blocks: { type: string; elements?: { action_id: string }[] }[] };
        expect(back.blocks.find((b) => b.type === "actions")!.elements!.map((e) => e.action_id)).toEqual(["tokki_done", "tokki_tomorrow"]);
      });

      it("되돌리기는 달력토끼 앱에서 온 것만 돈다", async () => {
        vi.stubEnv("SLACK_BEAVER_SIGNING_SECRET", BEAVER);
        vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const sent: string[] = [];
        vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(String(init.body)), new Response("ok")));
        expect((await SLACK(slackReq(press("tokki_undo", "{}", null), { secret: BEAVER }))).status).toBe(200);
        expect(sent).toHaveLength(0);
        expect(warn).toHaveBeenCalledWith("[slack] 처리기를 못 찾음", expect.objectContaining({ app: "beaver", actionIds: ["tokki_undo"] }));
        warn.mockRestore();
      });

      it("처리 중 예외는 500이 아니라 200과 누른 사람에게만 보이는 한 줄", async () => {
        vi.stubEnv("SLACK_TOKKI_SIGNING_SECRET", TOKKI);
        vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
        const repo = await getRepository();
        const spy = vi.spyOn(repo, "getOpsTask").mockRejectedValue(new Error("db down"));
        const err = vi.spyOn(console, "error").mockImplementation(() => {});
        const sent: Record<string, unknown>[] = [];
        vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), new Response("ok")));
        expect((await SLACK(slackReq(press("tokki_tomorrow", JSON.stringify({ id: "t", h: "- x" }), null), { secret: TOKKI }))).status).toBe(200);
        expect(sent[0]).toMatchObject({ response_type: "ephemeral", replace_original: false });
        expect(err).toHaveBeenCalledWith("[slack] 처리 중 예외", expect.objectContaining({ app: "tokki", actionId: "tokki_tomorrow", error: "db down" }));
        spy.mockRestore();
        err.mockRestore();
      });

      it("response_url이 ok가 아니면 상태와 본문 앞부분을 남긴다", async () => {
        vi.stubEnv("SLACK_TOKKI_SIGNING_SECRET", TOKKI);
        vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.stubGlobal("fetch", async () => new Response("invalid_blocks", { status: 400 }));
        const { t } = await newTask();
        expect((await SLACK(slackReq(press("tokki_done", JSON.stringify({ id: t.id, h: "- x" }), null), { secret: TOKKI }))).status).toBe(200);
        expect(warn).toHaveBeenCalledWith(
          "[slack] response_url 응답이 ok가 아님",
          expect.objectContaining({ app: "tokki", actionId: "tokki_done", status: 400, body: "invalid_blocks" }),
        );
        warn.mockRestore();
      });
    });

    it("앱 id를 넣었으면 api_app_id가 달라도 서명만으로 통과하지 않는다", async () => {
      vi.stubEnv("SLACK_BEAVER_SIGNING_SECRET", BEAVER);
      vi.stubEnv("SLACK_BEAVER_APP_ID", "A_BEAVER");
      vi.stubGlobal("fetch", async () => new Response("ok"));
      expect((await SLACK(slackReq(ack("U7", { api_app_id: "A_OTHER" }), { secret: BEAVER }))).status).toBe(401);
      expect((await SLACK(slackReq(ack("U7", { api_app_id: "A_BEAVER" }), { secret: BEAVER }))).status).toBe(200);
    });
  });
});
