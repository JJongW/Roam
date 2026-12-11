import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import { HEADER_INBOX_PREAMBLE, PENGUIN_HEADER_JOB, enqueuePenguinHeaderJob, kstStamp, parseHeaderMessage, type PenguinHeaderJob } from "./header";
import { DEFAULT_HEADER_INBOX_REL, HEADER_FAILED_LINE, appendHeaderInbox, headerInboxPath, runPenguinHeaderJob } from "./header-inbox";

const job = (over: Partial<PenguinHeaderJob> = {}): PenguinHeaderJob => ({
  body: "일미터 카드 3장 사진을 바꿔 달래요.\n새 사진은 메일에 있어요.",
  channel: "C0YEONRAK1",
  ts: "1765432100.000100",
  threadTs: null,
  // KST 12/11 14:03
  receivedAt: "2026-12-11T05:03:20.000Z",
  ...over,
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "header-inbox-"));
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("[헤더] 읽기", () => {
  it("첫 머리가 [헤더]일 때만 본문을 돌려준다", () => {
    expect(parseHeaderMessage("[헤더]\n본문")).toBe("본문");
    expect(parseHeaderMessage("  [헤더] 한 줄")).toBe("한 줄");
    expect(parseHeaderMessage("[Aside] [헤더] 한 줄")).toBe("한 줄");
    expect(parseHeaderMessage("[헤더]")).toBe("");
    expect(parseHeaderMessage("헤더에게: 본문")).toBeNull();
    expect(parseHeaderMessage("본문 [헤더]")).toBeNull();
  });

  it("받은 시각은 KST MM/DD HH:MM", () => {
    expect(kstStamp("2026-12-11T05:03:20.000Z")).toBe("12/11 14:03");
    expect(kstStamp("2026-12-31T15:30:00.000Z")).toBe("01/01 00:30");
  });
});

describe("헤더 받은편지함 파일", () => {
  it("경로는 HEADER_INBOX_PATH, 없으면 워커 레포 기준 ../Roam-design/docs/outreach/header-inbox.md", () => {
    expect(headerInboxPath({ HEADER_INBOX_PATH: "/x/inbox.md" }, "/w/Roam-worker")).toBe("/x/inbox.md");
    expect(headerInboxPath({}, "/w/Roam-worker")).toBe("/w/Roam-design/docs/outreach/header-inbox.md");
    expect(DEFAULT_HEADER_INBOX_REL).toBe("../Roam-design/docs/outreach/header-inbox.md");
  });

  it("파일이 없으면 머리말과 같이 만든다", async () => {
    const file = path.join(dir, "header-inbox.md");
    expect(await appendHeaderInbox(file, job())).toBe("written");
    expect(await readFile(file, "utf8")).toBe(
      `${HEADER_INBOX_PREAMBLE}\n## [헤더] 12/11 14:03 (슬랙)\n일미터 카드 3장 사진을 바꿔 달래요.\n새 사진은 메일에 있어요.\n출처: C0YEONRAK1/1765432100.000100\n`,
    );
  });

  it("있는 파일에는 빈 줄 하나를 두고 덧붙인다", async () => {
    const file = path.join(dir, "header-inbox.md");
    await writeFile(file, "# 손으로 만든 받은편지함\n메모", "utf8");
    await appendHeaderInbox(file, job());
    await appendHeaderInbox(file, job({ ts: "1765432200.000200", body: "두 번째", receivedAt: "2026-12-11T05:10:00.000Z" }));
    expect(await readFile(file, "utf8")).toBe(
      [
        "# 손으로 만든 받은편지함",
        "메모",
        "",
        "## [헤더] 12/11 14:03 (슬랙)",
        "일미터 카드 3장 사진을 바꿔 달래요.",
        "새 사진은 메일에 있어요.",
        "출처: C0YEONRAK1/1765432100.000100",
        "",
        "## [헤더] 12/11 14:10 (슬랙)",
        "두 번째",
        "출처: C0YEONRAK1/1765432200.000200",
        "",
      ].join("\n"),
    );
  });

  it("같은 ts는 두 번 쓰지 않는다", async () => {
    const file = path.join(dir, "header-inbox.md");
    await appendHeaderInbox(file, job());
    const once = await readFile(file, "utf8");
    expect(await appendHeaderInbox(file, job({ body: "다시 온 같은 글" }))).toBe("duplicate");
    expect(await readFile(file, "utf8")).toBe(once);
  });
});

describe("penguin_header 잡", () => {
  async function queued(over: Partial<PenguinHeaderJob> = {}) {
    const repo = new MockRepository();
    await enqueuePenguinHeaderJob(repo, job(over));
    const claimed = await repo.claimJob("test", [PENGUIN_HEADER_JOB]);
    return { repo, claimed: claimed! };
  }

  it("집어 파일에 쓰고 done으로 끝낸다. 비밀값이 파일에 들어가지 않는다", async () => {
    const { repo, claimed } = await queued();
    const file = path.join(dir, "header-inbox.md");
    const posts: unknown[] = [];
    expect(await runPenguinHeaderJob(claimed, { repo, file, post: async (p) => (posts.push(p), { ts: "1" }) })).toBe("written");
    expect((await repo.listJobs({ type: PENGUIN_HEADER_JOB }))[0].status).toBe("done");
    expect(posts).toEqual([]);
    expect(await readFile(file, "utf8")).not.toMatch(/xox[bp]-|SLACK_|TOKEN/);
  });

  it("쓰기 실패는 다시 하고, 마지막에도 실패하면 스레드에 한 줄 남긴다", async () => {
    const { repo, claimed } = await queued({ threadTs: "690.0" });
    // 없는 폴더: 부모를 만들지 않으니 실패한다.
    const file = path.join(dir, "no-such-dir", "header-inbox.md");
    const posts: { channel: string; threadTs: string; text: string }[] = [];
    const post = async (p: { channel: string; threadTs: string; text: string }) => (posts.push(p), { ts: "1" });
    expect(await runPenguinHeaderJob(claimed, { repo, file, post })).toBe("retry");
    expect(posts).toEqual([]);
    const [again] = await repo.listJobs({ type: PENGUIN_HEADER_JOB });
    expect(again.status).toBe("queued");
    expect(await runPenguinHeaderJob({ ...claimed, attempts: claimed.maxAttempts }, { repo, file, post })).toBe("failed");
    expect(posts).toEqual([{ channel: "C0YEONRAK1", threadTs: "690.0", text: HEADER_FAILED_LINE }]);
  });

  it("payload 모양이 틀리면 failed", async () => {
    const repo = new MockRepository();
    await repo.enqueueJob({ type: PENGUIN_HEADER_JOB, payload: { body: "" }, maxAttempts: 1 });
    const claimed = (await repo.claimJob("test", [PENGUIN_HEADER_JOB]))!;
    expect(await runPenguinHeaderJob(claimed, { repo, file: path.join(dir, "x.md"), post: async () => ({ ts: "1" }) })).toBe("failed");
  });
});
