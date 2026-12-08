import { beforeEach, describe, expect, it } from "vitest";
import { getRepository } from "@/lib/repositories";
import type { Repository } from "@/lib/repositories/types";
import type { IgComment, VocMail } from "@/lib/types";
import { runVocCleanup, vocCleanupCutoff, vocCleanupSummary } from "./cleanup";

const NOW = new Date("2026-12-09T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
let repo: Repository;

beforeEach(async () => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
  repo = await getRepository();
  for (const id of ["old", "old-voc", "new"]) await repo.saveIgComment({ commentId: id, text: id });
  const store = (globalThis as unknown as { __roamStore: { igComments: IgComment[] } }).__roamStore;
  const at: Record<string, string> = { old: daysAgo(91), "old-voc": daysAgo(120), new: daysAgo(89) };
  for (const c of store.igComments) c.receivedAt = at[c.commentId];
  await repo.linkIgCommentToVoc("old-voc", "11111111-1111-4111-8111-111111111111", "ai");
  await repo.saveVocMail({ sender: "a@x.kr", subject: null, body: "old mail", channel: "C", ts: "1" });
  await repo.saveVocMail({ sender: "b@x.kr", subject: null, body: "new mail", channel: "C", ts: "2" });
  const mails = (globalThis as unknown as { __roamStore: { vocMail: VocMail[] } }).__roamStore.vocMail;
  mails[0].receivedAt = daysAgo(100);
  mails[1].receivedAt = daysAgo(10);
});

describe("VOC 아닌 댓글 90일 뒤 지우기", () => {
  it("기준은 90일 전", () => {
    expect(vocCleanupCutoff(NOW)).toBe(daysAgo(90));
  });

  it("VOC로 안 간 90일 지난 댓글만 지운다. VOC로 간 것과 90일 안 된 것은 남긴다", async () => {
    const r = await runVocCleanup(repo, { now: NOW, apply: true });
    expect(r).toMatchObject({ comments: { matched: 1, deleted: 1 }, mail: { matched: 1, deleted: 1 } });
    expect(await repo.getIgComment("old")).toBeNull();
    expect(await repo.getIgComment("old-voc")).not.toBeNull();
    expect(await repo.getIgComment("new")).not.toBeNull();
    expect(vocCleanupSummary(r)).toBe("VOC로 안 간 댓글 1개 중 1개 지움, VOC로 안 간 메일 1개 중 1개 지움(2026-09-10 전에 받은 것)");
    expect(await repo.listUncheckedVocMail(5)).toHaveLength(1);
  });

  it("드라이런은 세기만 한다", async () => {
    const r = await runVocCleanup(repo, { now: NOW, apply: false });
    expect(r).toMatchObject({ comments: { matched: 1, deleted: 0 }, mail: { matched: 1, deleted: 0 } });
    expect(await repo.getIgComment("old")).not.toBeNull();
  });
});
