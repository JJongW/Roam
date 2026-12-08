import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";
import type { Repository } from "@/lib/repositories/types";
import { createMemoryPenguinStore } from "@/lib/penguin/store";
import { classifyComments, copyBrandReplies, labelTopics, mailVocText, sortVisitorMail } from "./run";
import { runVocPass, vocPassFailed, vocPassSummary } from "./pass";

let repo: Repository;
const log = vi.fn();

beforeEach(async () => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  repo = await getRepository();
  log.mockReset();
  await repo.saveIgComment({ commentId: "c1", text: "주차는 어디에 하나요?", fromUsername: "visitor_kim" });
  await repo.saveIgComment({ commentId: "c2", text: "@friend 같이 가자" });
  await repo.saveIgComment({ commentId: "c3", text: "지도가 안 열려요" });
});

const answer = (kinds: string[]) => async () => JSON.stringify({ items: kinds.map((kind, i) => ({ n: i + 1, kind })) });

describe("인스타 댓글 고르기", () => {
  it("질문과 불편만 원문 그대로 VOC로 옮기고(ai), 나머지는 결과만 남긴다", async () => {
    const r = await classifyComments({ repo, ask: answer(["question", "none", "complaint"]), apply: true, log });
    expect(r).toEqual({ notReady: false, checked: 3, toVoc: 2, failedBatches: 0 });
    const voc = await repo.listVocFeedback({ limit: 10 });
    if (voc === "not-ready") throw new Error("not-ready");
    expect(voc.map((v) => [v.source, v.text, v.sourceRef, v.addedBy, v.author]).sort()).toEqual([
      ["instagram", "주차는 어디에 하나요?", "c1", "ai", "@visitor_kim"],
      ["instagram", "지도가 안 열려요", "c3", "ai", null],
    ]);
    const c2 = await repo.getIgComment("c2");
    expect(c2).toMatchObject({ aiVerdict: "skip", aiReason: "해당 없음", vocFeedbackId: null });
    expect(await repo.listIgComments({ filter: "unchecked", limit: 10 })).toEqual([]);
    // 로그에 본문이 실리지 않는다.
    expect(JSON.stringify(log.mock.calls)).not.toContain("주차");
  });

  it("드라이런은 묻기만 하고 쓰지 않는다", async () => {
    await classifyComments({ repo, ask: answer(["question", "none", "complaint"]), apply: false, log });
    expect(await repo.listVocFeedback({ limit: 10 })).toEqual([]);
    expect(await repo.listIgComments({ filter: "unchecked", limit: 10 })).toHaveLength(3);
  });

  it("답이 깨지면 그 묶음을 남겨 다음 회차에 다시 묻는다", async () => {
    const r = await classifyComments({ repo, ask: async () => "모르겠어요", apply: true, log });
    expect(r.failedBatches).toBe(1);
    expect(await repo.listIgComments({ filter: "unchecked", limit: 10 })).toHaveLength(3);
    const ok = { notReady: false, checked: 0, toVoc: 0, failedBatches: 0 };
    expect(vocPassFailed({ comments: r, replies: ok, mail: ok, topics: ok })).toBe(true);
  });

  it("사람이 먼저 올린 댓글은 다시 옮기지 않는다", async () => {
    const added = await repo.addVocItem({ source: "instagram", text: "주차는 어디에 하나요?", sourceRef: "c1", addedBy: "ted@roam.kr" });
    if (added === "not-ready") throw new Error("not-ready");
    await repo.linkIgCommentToVoc("c1", added.feedback.id, "ted@roam.kr");
    await classifyComments({ repo, ask: answer(["question", "none", "none"]), apply: true, log });
    const voc = await repo.listVocFeedback({ limit: 10 });
    if (voc === "not-ready") throw new Error("not-ready");
    expect(voc).toHaveLength(1);
    expect(voc[0].addedBy).toBe("ted@roam.kr");
  });

  it("같은 댓글을 두 번 옮겨도 VOC는 한 줄이다", async () => {
    const a = await repo.addVocItem({ source: "instagram", text: "x", sourceRef: "c9", addedBy: "ai" });
    const b = await repo.addVocItem({ source: "instagram", text: "x", sourceRef: "c9", addedBy: "ai" });
    if (a === "not-ready" || b === "not-ready") throw new Error("not-ready");
    expect(b.created).toBe(false);
    expect(b.feedback.id).toBe(a.feedback.id);
  });

  it("한 회차 요약", async () => {
    const comments = answer(["question", "none", "complaint"]);
    const ask = async (p: string) =>
      p.includes("주제 하나를 붙입니다") ? JSON.stringify({ items: [{ n: 1, topic: "운영 시간" }, { n: 2, topic: "운영 시간" }] }) : comments();
    const r = await runVocPass({ repo, ask, apply: true, log });
    expect(vocPassSummary(r)).toBe("댓글 3개 읽고 2개 VOC로, 브랜드 답장 표 없음, 메일 0개 읽고 0개 VOC로, 주제 2개 읽고 2개 붙임");
    expect(vocPassFailed(r)).toBe(false);
  });
});


describe("브랜드 답장의 서비스 얘기", () => {
  it("원문에서 찾은 문장만 VOC로(brand_reply, 브랜드 이름, 행사), 서비스 얘기가 없는 답장은 표시만", async () => {
    const inbound = createMemoryPenguinStore();
    const a = await inbound.saveInbound({ participantId: "pt1", exhibitionId: "ex1", kind: "email", sender: "hi@brand.kr", subject: null, body: "사진은 써도 돼요.\n앱 지도가 보기 편했어요.", channel: "C", ts: "1" });
    const b = await inbound.saveInbound({ participantId: "pt2", exhibitionId: "ex1", kind: "instagram", sender: "brand2", subject: null, body: "사진 보내 드려요.", channel: "C", ts: "2" });
    const ask = async () => JSON.stringify({ items: [{ n: 1, quotes: ["앱 지도가 보기 편했어요.", "지어낸 칭찬이에요"] }, { n: 2, quotes: [] }] });
    const r = await copyBrandReplies({ repo, ask, apply: true, log, inbound, brandName: (id) => (id === "pt1" ? "일미터" : null), fairSlug: () => "magok-2026", now: new Date("2026-01-15T00:00:00Z") });
    expect(r).toEqual({ notReady: false, checked: 2, toVoc: 1, failedBatches: 0 });
    const voc = await repo.listVocFeedback({ limit: 10 });
    if (voc === "not-ready") throw new Error("not-ready");
    expect(voc).toHaveLength(1);
    expect(voc[0]).toMatchObject({ source: "brand_reply", text: "앱 지도가 보기 편했어요.", sourceRef: a.id, author: "일미터", exhibitionSlug: "magok-2026", addedBy: "ai" });
    expect(await inbound.listInboundForVoc(10, "2025-01-01T00:00:00Z")).toEqual([]);
    expect(b.id).toBeTruthy();
  });

  it("최근 30일 안에 받은 답장만 읽는다", async () => {
    const inbound = createMemoryPenguinStore();
    await inbound.saveInbound({ participantId: "pt1", exhibitionId: "ex1", kind: "email", sender: "hi@brand.kr", subject: null, body: "앱 지도가 보기 편했어요.", channel: "C", ts: "1" });
    const asked: string[] = [];
    const ask = async (p: string) => (asked.push(p), "{\"items\":[]}");
    const r = await copyBrandReplies({ repo, ask, apply: true, log, inbound, brandName: () => null, fairSlug: () => null, now: new Date("2026-03-01T00:00:00Z") });
    expect(r.checked).toBe(0);
    expect(asked).toEqual([]);
  });
});

describe("방문객 메일", () => {
  it("방문객 메일만 제목과 본문 그대로 VOC로, 나머지는 결과만", async () => {
    await repo.saveVocMail({ sender: "v@gmail.com", subject: "문의", body: "지도가 안 열려요", channel: "C", ts: "1" });
    await repo.saveVocMail({ sender: "ad@shop.kr", subject: "광고", body: "할인", channel: "C", ts: "2" });
    const prompts: string[] = [];
    const ask = async (p: string) => {
      prompts.push(p);
      return '{"items":[{"n":1,"kind":"visitor"},{"n":2,"kind":"other"}]}';
    };
    const r = await sortVisitorMail({ repo, ask, apply: true, log });
    expect(r.toVoc).toBe(1);
    expect(prompts[0]).not.toContain("v@gmail.com");
    const voc = await repo.listVocFeedback({ limit: 10 });
    if (voc === "not-ready") throw new Error("not-ready");
    expect(voc).toHaveLength(1);
    expect(voc[0]).toMatchObject({ source: "mail", text: "문의\n\n지도가 안 열려요", author: "v@gmail.com" });
    expect(await repo.listUncheckedVocMail(10)).toEqual([]);
  });

  it("너무 긴 메일은 앞부분만 옮기고 표시한다", () => {
    expect(mailVocText(null, "가".repeat(20_000)).endsWith("(뒷부분은 메일에 있어요)")).toBe(true);
    expect([...mailVocText(null, "가".repeat(20_000))].length).toBeLessThanOrEqual(10_000);
    expect(mailVocText("  ", "본문")).toBe("본문");
  });
});

describe("AI 주제 붙이기", () => {
  it("빈 주제에만 붙이고, 사람이 붙인 주제는 덮지 않고, 못 다듬은 주제는 비워 두되 다시 묻지 않는다", async () => {
    await repo.insertVocFeedback({ entry: "romi", platform: "ios", text: "지도가 느려요" });
    await repo.insertVocFeedback({ entry: "settings", platform: "web", text: "전시 정보가 틀려요" });
    const human = await repo.addVocItem({ source: "instagram_dm", text: "로그인이 안 돼요", sourceRef: "paste:1", addedBy: "ted@roam.kr" });
    if (human === "not-ready") throw new Error("not-ready");
    const list0 = await repo.listVocFeedback({ limit: 10 });
    if (list0 === "not-ready") throw new Error("not-ready");
    list0.find((f) => f.id === human.feedback.id);
    const store = (globalThis as unknown as { __roamStore: { vocFeedback: { id: string; tags: string[] }[] } }).__roamStore;
    store.vocFeedback.find((f) => f.id === human.feedback.id)!.tags = ["계정"];
    const prompts: string[] = [];
    const ask = async (p: string) => {
      prompts.push(p);
      const order = [...p.matchAll(/<item n="(\d+)" source="[^"]+">([^<]*)<\/item>/g)].map((m) => ({ n: Number(m[1]), text: m[2] }));
      const topicOf = (t: string) => (t.includes("느려") ? "지도 로딩" : t.includes("전시") ? "전시 정보" : "로그인");
      return JSON.stringify({ items: order.map((o) => ({ n: o.n, topic: topicOf(o.text) })) });
    };
    const r = await labelTopics({ repo, ask, apply: true, log });
    expect(r).toMatchObject({ checked: 3, toVoc: 1 });
    expect(prompts[0]).toContain("이미 쓰는 주제: 계정");
    const list = await repo.listVocFeedback({ limit: 10 });
    if (list === "not-ready") throw new Error("not-ready");
    const tagOf = (t: string) => list.find((f) => f.text === t)!.tags;
    expect(tagOf("지도가 느려요")).toEqual(["지도 로딩"]);
    expect(tagOf("전시 정보가 틀려요")).toEqual([]);
    expect(tagOf("로그인이 안 돼요")).toEqual(["계정"]);
    expect(await repo.listVocForTopic(10)).toEqual([]);
  });
});
