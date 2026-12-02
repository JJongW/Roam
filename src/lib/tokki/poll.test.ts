import { describe, expect, it } from "vitest";
import { MockRepository } from "@/lib/mock/repository";
import type { SlackMessage, PostInput } from "@/lib/slack/client";
import { runPoll, type PollDeps } from "./poll";
import { applyTemplate, confirmPlan, setPicked } from "./plan";
import { TPL_BIG, TPL_MAP } from "./templates";
import { EMPTY_POLL_STATE, type TokkiPollState } from "./state";
import type { Exhibition } from "@/lib/types";

const NOW = Date.parse("2026-12-02T10:00:00+09:00");

function fair(id: string, startDate: string, endDate: string): Exhibition {
  return {
    id,
    slug: id,
    name: `박람회 ${id}`,
    venue: "코엑스",
    description: "",
    startDate,
    endDate,
    mapWidth: 0,
    mapHeight: 0,
    tips: {} as Exhibition["tips"],
    createdAt: "",
  };
}

// mock 저장소는 프로세스 하나에 같은 store를 쓴다. 테스트끼리 메시지 ts가 겹치지 않게 전역으로 센다.
let n = 0;

function fakeSlack() {
  const posts: PostInput[] = [];
  const updates: { ts: string; text: string }[] = [];
  const threads = new Map<string, SlackMessage[]>();
  return {
    posts,
    updates,
    threads,
    slack: {
      async postMessage(input: PostInput) {
        n += 1;
        posts.push(input);
        return { channel: "C0TOKKI00", ts: `1764640000.${String(n).padStart(6, "0")}` };
      },
      async updateMessage(input: { channel: string; ts: string; text: string; blocks?: unknown[] }) {
        updates.push({ ts: input.ts, text: input.text });
      },
      async replies(_channel: string, ts: string) {
        return [{ ts }, ...(threads.get(ts) ?? [])];
      },
    },
  };
}

function deps(repo: MockRepository, slack: ReturnType<typeof fakeSlack>["slack"], saved: TokkiPollState[]): PollDeps {
  return {
    repo,
    slack,
    nowMs: NOW,
    approvers: ["UTED"],
    dryRun: false,
    save: (s) => saved.push(structuredClone(s)),
    log: () => {},
  };
}

const fresh = (): TokkiPollState => structuredClone(EMPTY_POLL_STATE);

describe("달력토끼 읽기", () => {
  it("다가오는 박람회는 제안을 올리고(할 일은 아직 안 생김), 끝난 박람회는 조용히 본 것으로 적는다", async () => {
    const repo = new MockRepository();
    const s = fakeSlack();
    const saved: TokkiPollState[] = [];
    const fairs = [fair("poll-a", "2027-01-15", "2027-01-18"), fair("poll-old", "2026-11-01", "2026-11-03")];
    const state = await runPoll(deps(repo, s.slack, saved), fresh(), fairs);

    expect(s.posts).toHaveLength(1);
    expect(s.posts[0].text.split("\n")[0]).toBe("새 박람회 1건, 할 일 제안 7건(고른 것 7건)");
    expect(state.fairIds.sort()).toEqual(["poll-a", "poll-old"]);
    const tasks = await repo.listOpsTasks({ exhibitionId: "poll-a" });
    expect(tasks.map((t) => t.slackNo)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(tasks.every((t) => t.status === "proposed" && t.picked)).toBe(true);
    expect(new Set(tasks.map((t) => t.slackTs)).size).toBe(1);
    const ts = Object.keys(state.threads)[0];
    expect(tasks[0].slackTs).toBe(ts);
    expect(await repo.getOpsFairPlan("poll-a")).toMatchObject({ status: "proposed", templateId: TPL_BIG, slackTs: ts });
    expect(state.threads[ts].renderedAt).toBeTruthy();
    // 확정 전에는 시각별 알림에 실리지 않는다.
    expect(await repo.listOpsTasks({ exhibitionId: "poll-a", status: ["open"] })).toHaveLength(0);

    // 다시 돌아도 같은 박람회를 또 올리지 않는다.
    await runPoll(deps(repo, s.slack, saved), state, fairs);
    expect(s.posts).toHaveLength(1);
  });

  it("상태 파일을 잃어도 이미 슬랙에 실린 제안은 다시 올리지 않는다", async () => {
    const repo = new MockRepository();
    const s = fakeSlack();
    const fairs = [fair("poll-b", "2027-01-15", "2027-01-18")];
    await runPoll(deps(repo, s.slack, []), fresh(), fairs);
    await runPoll(deps(repo, s.slack, []), fresh(), fairs);
    expect(s.posts).toHaveLength(1);
    expect(await repo.listOpsTasks({ exhibitionId: "poll-b" })).toHaveLength(7);
  });

  it("어드민에서 먼저 고른 틀이 있으면 그 제안을 올린다", async () => {
    const repo = new MockRepository();
    const s = fakeSlack();
    const f = fair("poll-pre", "2027-01-15", "2027-01-18");
    await applyTemplate(repo, f, TPL_MAP, "2026-12-02");
    await runPoll(deps(repo, s.slack, []), fresh(), [f]);
    expect(s.posts[0].text.split("\n")[0]).toBe("새 박람회 1건, 할 일 제안 2건(고른 것 2건)");
  });

  it("제안 스레드 답장: 빼기는 뺀 것으로 두고, 더한 줄도 제안이며, 원 메시지를 다시 그린다", async () => {
    const repo = new MockRepository();
    const s = fakeSlack();
    const fairs = [fair("poll-c", "2027-01-15", "2027-01-18")];
    const state = await runPoll(deps(repo, s.slack, []), fresh(), fairs);
    const ts = Object.keys(state.threads)[0];
    s.threads.set(ts, [
      { ts: "1764640100.000001", user: "UOTHER", text: "1 빼기" },
      { ts: "1764640200.000001", user: "UTED", text: "2 12/30\n1 빼기\n+ 굿즈 사진 받기 1/3" },
      { ts: "1764640300.000001", user: "UTED", text: "좋아요" },
    ]);
    await runPoll(deps(repo, s.slack, []), state, fairs);

    const tasks = await repo.listOpsTasks({ slackTs: ts });
    expect(tasks.find((t) => t.slackNo === 1)).toMatchObject({ status: "proposed", picked: false });
    expect(tasks.find((t) => t.slackNo === 2)?.dueOn).toBe("2026-12-30");
    expect(tasks.find((t) => t.slackNo === 8)).toMatchObject({ title: "굿즈 사진 받기", dueOn: "2027-01-03", source: "slack", status: "proposed" });
    expect(s.updates).toHaveLength(1);
    expect(s.updates[0].text).toContain("[넣음] 8. 굿즈 사진 받기, 1/3까지");
    expect(s.updates[0].text).toContain("[뺌] 1. 참가 브랜드 인입");
    const threadPosts = s.posts.filter((p) => p.threadTs === ts).map((p) => p.text);
    expect(threadPosts[0]).toBe("고쳤어요: 2번 마감 12/30, 1번 뺌, 8번 굿즈 사진 받기 더함(1/3까지)");
    expect(threadPosts[1]).toMatch(/^못 알아들은 줄: "좋아요"\. 이렇게 써 주세요/);
    expect(state.threads[ts].lastReplyTs).toBe("1764640300.000001");

    // 같은 답장을 다시 반영하지 않고, 제안이 그대로면 메시지도 다시 그리지 않는다.
    await runPoll(deps(repo, s.slack, []), state, fairs);
    expect(s.posts.filter((p) => p.threadTs === ts)).toHaveLength(2);
    expect(s.updates).toHaveLength(1);
  });

  it("확정한 뒤 스레드 답장은 0079처럼 할 일을 고치고 지운다", async () => {
    const repo = new MockRepository();
    const s = fakeSlack();
    const fairs = [fair("poll-e", "2027-01-15", "2027-01-18")];
    const state = await runPoll(deps(repo, s.slack, []), fresh(), fairs);
    const ts = Object.keys(state.threads)[0];
    await confirmPlan(repo, "poll-e", "slack:UTED");
    s.threads.set(ts, [{ ts: "1764640200.000002", user: "UTED", text: "3 빼기\n+ 현장 사진 1/16" }]);
    await runPoll(deps(repo, s.slack, []), state, fairs);
    const tasks = await repo.listOpsTasks({ slackTs: ts });
    expect(tasks.find((t) => t.slackNo === 3)).toBeUndefined();
    expect(tasks.find((t) => t.slackNo === 8)).toMatchObject({ status: "open", source: "slack" });
    expect(s.updates.at(-1)!.text.split("\n")[0]).toBe("새 박람회 1건, 할 일 7건 확정(큰 박람회)");
  });

  it("어드민에서 고친 제안은 다음 회차에 메시지를 다시 그린다(한 번만)", async () => {
    const repo = new MockRepository();
    const s = fakeSlack();
    const fairs = [fair("poll-f", "2027-01-15", "2027-01-18")];
    const state = await runPoll(deps(repo, s.slack, []), fresh(), fairs);
    const ts = Object.keys(state.threads)[0];
    const [first] = await repo.listOpsTasks({ exhibitionId: "poll-f" });
    await setPicked(repo, "poll-f", first.id, false);
    await runPoll(deps(repo, s.slack, []), state, fairs);
    expect(s.updates).toHaveLength(1);
    expect(s.updates[0].ts).toBe(ts);
    expect(s.updates[0].text.split("\n")[0]).toBe("새 박람회 1건, 할 일 제안 7건(고른 것 6건)");
    await runPoll(deps(repo, s.slack, []), state, fairs);
    expect(s.updates).toHaveLength(1);
  });

  it("0081 전에 보낸 추천안(renderedAt 없음)은 처음 볼 때 시각만 적고 다시 그리지 않는다", async () => {
    const repo = new MockRepository();
    const s = fakeSlack();
    const fairs = [fair("poll-g", "2027-01-15", "2027-01-18")];
    const state = await runPoll(deps(repo, s.slack, []), fresh(), fairs);
    const ts = Object.keys(state.threads)[0];
    delete state.threads[ts].renderedAt;
    await repo.saveOpsFairPlan("poll-g", {});
    await runPoll(deps(repo, s.slack, []), state, fairs);
    expect(s.updates).toHaveLength(0);
    expect(state.threads[ts].renderedAt).toBe((await repo.getOpsFairPlan("poll-g"))!.updatedAt);
  });

  it("dry-run은 DB를 고치지 않는다", async () => {
    const repo = new MockRepository();
    const s = fakeSlack();
    await runPoll({ ...deps(repo, s.slack, []), dryRun: true }, fresh(), [fair("poll-d", "2027-01-15", "2027-01-18")]);
    expect(s.posts).toHaveLength(1);
    expect(s.posts[0].text.split("\n")[0]).toBe("새 박람회 1건, 할 일 제안 7건(고른 것 7건)");
    expect(await repo.listOpsTasks({ exhibitionId: "poll-d" })).toHaveLength(0);
    expect(await repo.getOpsFairPlan("poll-d")).toBeNull();
  });
});
