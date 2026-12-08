import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "test-app-secret";

const mocks = vi.hoisted(() => ({
  sendPrivateReply: vi.fn(async () => {}),
  replyToComment: vi.fn(async () => {}),
  claim: vi.fn(async () => true),
  markResult: vi.fn(async () => {}),
  fetchMediaCaption: vi.fn(async (): Promise<string> => ""),
  saveIgComment: vi.fn(async (): Promise<"saved" | "duplicate" | "not-ready"> => "saved"),
}));

vi.mock("@/lib/repositories", () => ({
  getRepository: async () => ({ saveIgComment: mocks.saveIgComment }),
}));

vi.mock("@/lib/env", () => ({
  env: {
    IG_APP_SECRET: "test-app-secret",
    IG_WEBHOOK_VERIFY_TOKEN: "verify-me",
    IG_ACCESS_TOKEN: "token",
    IG_USER_ID: "ig_self",
  },
  hasInstagramDm: true,
}));
vi.mock("@/lib/instagram/graph", () => ({
  sendPrivateReply: mocks.sendPrivateReply,
  replyToComment: mocks.replyToComment,
  fetchMediaCaption: mocks.fetchMediaCaption,
}));
// 운영 규칙은 게시 전이라 꺼져 있을 수 있다. 라우트 흐름만 보려고 m1에 묶인 규칙 하나를 준다.
vi.mock("@/lib/instagram/dm-rules.generated.json", () => ({
  default: {
    version: "comment-dm-rules.v1",
    rules: [
      { id: "test-map", keywords: ["지도"], mediaIds: ["m1"], message: "링크", publicReply: "DM 보냈어요" },
      { id: "test-caption", keywords: ["지도"], mediaIds: [], captionIncludes: ["테스트 페어", '"지도"'], message: "캡션 링크" },
    ],
  },
}));
vi.mock("@/lib/instagram/store", () => ({
  createDmStore: () => ({ claim: mocks.claim, markResult: mocks.markResult }),
}));

import { GET, POST } from "./route";

const URL_BASE = "https://roam.test/api/instagram/webhook";

function sign(body: string) {
  return `sha256=${createHmac("sha256", SECRET).update(body, "utf8").digest("hex")}`;
}

function post(body: string, signature: string | null) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (signature) headers["x-hub-signature-256"] = signature;
  return new Request(URL_BASE, { method: "POST", body, headers });
}

const payload = JSON.stringify({
  object: "instagram",
  entry: [
    {
      id: "ig_self",
      changes: [
        {
          field: "comments",
          value: { id: "c1", text: "지도 주세요", from: { id: "u1", username: "visitor" }, media: { id: "m1" } },
        },
      ],
    },
  ],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("GET 웹훅 확인", () => {
  it("verify token이 맞으면 challenge를 돌려준다", async () => {
    const res = await GET(
      new Request(`${URL_BASE}?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=abc123`),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("abc123");
  });

  it("토큰이 틀리면 403", async () => {
    const res = await GET(
      new Request(`${URL_BASE}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123`),
    );
    expect(res.status).toBe(403);
  });
});

describe("POST 댓글 이벤트", () => {
  it("서명이 틀리면 401이고 DM을 보내지 않는다", async () => {
    const res = await POST(post(payload, "sha256=deadbeef"));
    expect(res.status).toBe(401);
    expect(mocks.sendPrivateReply).not.toHaveBeenCalled();
  });

  it("서명이 없으면 401", async () => {
    const res = await POST(post(payload, null));
    expect(res.status).toBe(401);
  });

  it("서명이 맞으면 200 EVENT_RECEIVED이고 DM을 한 번 보낸다", async () => {
    const res = await POST(post(payload, sign(payload)));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("EVENT_RECEIVED");
    expect(mocks.sendPrivateReply).toHaveBeenCalledTimes(1);
    expect(mocks.sendPrivateReply).toHaveBeenCalledWith("c1", expect.any(String));
  });

  it("mediaIds에 없는 게시물은 캡션을 읽어 맞으면 보낸다(캐시로 두 번째는 다시 안 읽는다)", async () => {
    mocks.fetchMediaCaption.mockResolvedValue('테스트 페어 소개\n댓글에 "지도"라고 남겨 주세요');
    const on = (id: string) => payload.replace('"c1"', `"${id}"`).replace('"m1"', '"m-cap"');
    const first = on("c-cap-1");
    const second = on("c-cap-2");
    expect((await POST(post(first, sign(first)))).status).toBe(200);
    expect((await POST(post(second, sign(second)))).status).toBe(200);
    expect(mocks.sendPrivateReply).toHaveBeenCalledWith("c-cap-1", "캡션 링크");
    expect(mocks.sendPrivateReply).toHaveBeenCalledWith("c-cap-2", "캡션 링크");
    expect(mocks.fetchMediaCaption).toHaveBeenCalledTimes(1);
    expect(mocks.fetchMediaCaption).toHaveBeenCalledWith("m-cap");
  });

  it("댓글 원문을 규칙과 상관없이 저장한다(VOC, 0096)", async () => {
    const other = payload.replace('"지도 주세요"', '"주차는 어디에 하나요?"').replace('"c1"', '"c-voc"');
    expect((await POST(post(other, sign(other)))).status).toBe(200);
    expect(mocks.sendPrivateReply).not.toHaveBeenCalled();
    expect(mocks.saveIgComment).toHaveBeenCalledWith({
      commentId: "c-voc",
      text: "주차는 어디에 하나요?",
      mediaId: "m1",
      parentId: undefined,
      fromId: "u1",
      fromUsername: "visitor",
    });
  });

  it("원문 저장이 실패해도 DM은 그대로 보낸다", async () => {
    mocks.saveIgComment.mockRejectedValueOnce(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(post(payload, sign(payload)));
    expect(res.status).toBe(200);
    expect(mocks.sendPrivateReply).toHaveBeenCalledTimes(1);
  });

  it("우리 계정이 단 댓글은 저장하지 않는다", async () => {
    const own = payload.replace('"id": "u1"', '"id": "ig_self"').replace('{ id: "u1"', '{ id: "ig_self"').replace('"u1"', '"ig_self"');
    expect((await POST(post(own, sign(own)))).status).toBe(200);
    expect(mocks.saveIgComment).not.toHaveBeenCalled();
  });

  it("JSON이 깨지면 400", async () => {
    const bad = "{not json";
    const res = await POST(post(bad, sign(bad)));
    expect(res.status).toBe(400);
  });

  it("선점 단계가 throw하면 500(Meta 재전송 유도)", async () => {
    mocks.claim.mockRejectedValueOnce(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(post(payload, sign(payload)));
    expect(res.status).toBe(500);
    expect(mocks.sendPrivateReply).not.toHaveBeenCalled();
  });
});
