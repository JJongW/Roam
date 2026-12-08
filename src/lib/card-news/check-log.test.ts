import { describe, expect, it } from "vitest";
import { clipSummary, latestByStep, parseRecordArgs, problemsSummary, type CardNewsCheck } from "./check-log";
import { createMemoryCheckStore } from "./check-log-store";
import { episodeSteps } from "./calendar";

const row = (o: Partial<CardNewsCheck>): CardNewsCheck => ({
  id: "c",
  episodeId: "e1",
  step: "copy_lint",
  result: "pass",
  checkedAt: "2026-12-08T05:00:00Z",
  source: "card-news:check",
  summary: null,
  detail: null,
  ...o,
});

describe("검사 기록 기록 명령 인자", () => {
  it("--exit-code 0은 통과, 그 밖은 걸림", () => {
    const base = ["--episode", "newyear-store-2026:6", "--step", "copy_lint"];
    expect(parseRecordArgs([...base, "--exit-code", "0"])).toMatchObject({ ok: true, args: { result: "pass", dryRun: false, summary: null } });
    expect(parseRecordArgs(["--", ...base, "--exit-code", "2", "--summary", "  3장  대시  ", "--dry-run"])).toMatchObject({
      ok: true,
      args: { result: "fail", summary: "3장 대시", dryRun: true },
    });
  });
  it("ig:publish가 남기는 단계, 둘 다 또는 둘 다 없는 결과, 모르는 값은 받지 않는다", () => {
    const base = ["--episode", "x:1"];
    expect(parseRecordArgs([...base, "--step", "dry_run", "--result", "pass"]).ok).toBe(false);
    expect(parseRecordArgs([...base, "--step", "humanize"]).ok).toBe(false);
    expect(parseRecordArgs([...base, "--step", "humanize", "--result", "pass", "--exit-code", "0"]).ok).toBe(false);
    expect(parseRecordArgs([...base, "--step", "humanize", "--result", "ok"]).ok).toBe(false);
    expect(parseRecordArgs([...base, "--step", "humanize", "--exit-code", "x"]).ok).toBe(false);
    expect(parseRecordArgs(["--step", "humanize", "--result", "pass"]).ok).toBe(false);
  });
});

describe("요약과 단계별 마지막 줄", () => {
  it("요약은 300자에서 자르고 이유 셋부터 줄인다", () => {
    expect([...clipSummary("가".repeat(400))!]).toHaveLength(300);
    expect(clipSummary("  ")).toBeNull();
    expect(problemsSummary(["a", "b", "c", "d"])).toBe("a / b 외 2건");
    expect(problemsSummary([])).toBeNull();
  });
  it("단계마다 가장 최근 줄과 돌린 횟수", () => {
    const m = latestByStep([
      row({ id: "1", checkedAt: "2026-12-08T01:00:00Z", result: "fail" }),
      row({ id: "2", checkedAt: "2026-12-08T03:00:00Z" }),
      row({ id: "3", step: "humanize", checkedAt: "2026-12-08T02:00:00Z" }),
    ]);
    expect(m.get("copy_lint")).toMatchObject({ latest: { id: "2" }, runs: 2 });
    expect(m.get("humanize")?.runs).toBe(1);
    expect(m.has("dry_run")).toBe(false);
  });
});

describe("회차 단계 칸(0092)", () => {
  const ep = { status: "ready" as const, postedAt: null, exportDir: null };
  it("통과는 done과 시각, 걸림은 fail과 이유, 기록 없는 단계는 기록 없음 그대로", () => {
    const steps = episodeSteps(ep, false, null, [
      row({ step: "copy_lint", result: "fail", summary: "3장 가운뎃점", checkedAt: "2026-12-08T05:30:00Z" }),
      row({ step: "dry_run", result: "pass", checkedAt: "2026-12-08T06:00:00Z", source: "ig:publish" }),
      row({ step: "dry_run", result: "fail", checkedAt: "2026-12-08T04:00:00Z", source: "ig:publish" }),
    ]);
    const by = (l: string) => steps.find((s) => s.label === l);
    expect(by("문구 검사")).toMatchObject({ state: "fail", status: "걸림 12-08 14:30", note: "3장 가운뎃점" });
    expect(by("드라이런(--check)")).toMatchObject({ state: "done", status: "통과 12-08 15:00", note: "2번 돌림" });
    expect(by("윤문")).toMatchObject({ state: "gap", status: "기록 없음" });
    expect(by("허락 문")).toMatchObject({ state: "gap", status: "기록 없음" });
    // 미리보기 기록이 없으면 예전처럼 미리보기 줄이 있는지로 본다.
    expect(by("카드 장 미리보기와 캡션")).toMatchObject({ state: "gap", status: "기록 없음" });
    expect(episodeSteps(ep, true, null).find((s) => s.label === "카드 장 미리보기와 캡션")).toMatchObject({ state: "done", status: "있음" });
  });
});

describe("게시 단계 칸", () => {
  it("올리기 전 게시 걸림은 마지막 칸에 걸림으로, 통과만 있으면 게시 뒤 그대로", () => {
    const ep = { status: "ready" as const, postedAt: null, exportDir: null };
    expect(episodeSteps(ep, false, null, [row({ step: "publish", result: "fail", summary: "승인한 것과 달라요" })]).at(-1)).toMatchObject({
      state: "fail",
      note: "승인한 것과 달라요",
    });
    expect(episodeSteps(ep, false, null, [row({ step: "publish", result: "pass" })]).at(-1)).toMatchObject({ state: "todo", status: "게시 뒤" });
  });
});

describe("메모리 저장소", () => {
  it("덧붙이고 편별로 최근 것 먼저 읽는다", async () => {
    const store = createMemoryCheckStore();
    await store.add({ episodeId: "e1", step: "humanize", result: "pass", source: "card-news:check", summary: null, detail: null, checkedAt: "2026-12-08T01:00:00Z" });
    await store.add({ episodeId: "e1", step: "copy_lint", result: "fail", source: "card-news:check", summary: "x", detail: null, checkedAt: "2026-12-08T02:00:00Z" });
    await store.add({ episodeId: "e2", step: "humanize", result: "pass", source: "card-news:check", summary: null, detail: null });
    const rows = await store.list(["e1"]);
    expect(rows.map((r) => r.step)).toEqual(["copy_lint", "humanize"]);
    expect(await store.list([])).toEqual([]);
  });
});
