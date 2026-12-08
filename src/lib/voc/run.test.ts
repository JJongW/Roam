import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";
import type { Repository } from "@/lib/repositories/types";
import { classifyComments } from "./run";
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
    expect(vocPassFailed({ comments: r })).toBe(true);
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
    const r = await runVocPass({ repo, ask: answer(["question", "none", "complaint"]), apply: true, log });
    expect(vocPassSummary(r)).toBe("댓글 3개 읽고 2개 VOC로");
    expect(vocPassFailed(r)).toBe(false);
  });
});
