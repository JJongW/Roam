// 카드뉴스 편의 검사 기록(0092, 2026-12-07 PRD 인터뷰 10). 순수, I/O 없음.
//
// 윤문, 문구 검사, 브랜드 검토, 드라이런(ig:publish --check), 허락 문, 미리보기 결과를 편마다 한 줄씩 덧붙인다.
// ig:publish가 넷(드라이런, 허락 문, 미리보기, 게시 --publish)을 스스로 남기고, Roam 밖(Roam-design)에서 도는 셋은
// npm run card-news:check가 넣는다. 사람이 입력하는 칸은 없다. 화면은 단계마다 가장 최근 줄을 보여 준다.

export const CHECK_STEPS = ["humanize", "copy_lint", "brand_review", "dry_run", "permission_gate", "preview", "publish"] as const;
export type CheckStep = (typeof CHECK_STEPS)[number];
export type CheckResult = "pass" | "fail";

export const CHECK_STEP_LABEL: Record<CheckStep, string> = {
  humanize: "윤문",
  copy_lint: "문구 검사",
  brand_review: "브랜드 검토",
  dry_run: "드라이런",
  permission_gate: "허락 문",
  preview: "미리보기",
  publish: "게시",
};

/** Roam 밖에서 돌아 기록 명령으로만 들어오는 단계. */
export const EXTERNAL_STEPS: CheckStep[] = ["humanize", "copy_lint", "brand_review"];

/** 남긴 곳(0092 source). */
export const CHECK_SOURCE_PUBLISH = "ig:publish";
export const CHECK_SOURCE_RECORD = "card-news:check";

export const SUMMARY_MAX = 300;

export interface CardNewsCheck {
  id: string;
  episodeId: string;
  step: CheckStep;
  result: CheckResult;
  checkedAt: string;
  source: string;
  summary: string | null;
  detail: Record<string, unknown> | null;
}

/** 새로 남길 한 줄(편은 부르는 쪽이 `<박람회 slug>:<번호>`로 찾는다). */
export type CheckEntry = Pick<CardNewsCheck, "step" | "result" | "source" | "summary" | "detail">;

export const isCheckStep = (s: string): s is CheckStep => (CHECK_STEPS as readonly string[]).includes(s);

/** 요약은 300자에서 자른다(표 제약). 비면 null. */
export function clipSummary(s: string | null | undefined): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  return [...t].length > SUMMARY_MAX ? `${[...t].slice(0, SUMMARY_MAX - 1).join("")}…` : t;
}

/** 걸린 이유 여럿을 한 줄로. 앞 두 개와 나머지 수. */
export function problemsSummary(problems: string[]): string | null {
  if (!problems.length) return null;
  const head = problems.slice(0, 2).join(" / ");
  return clipSummary(problems.length > 2 ? `${head} 외 ${problems.length - 2}건` : head);
}

/** 단계마다 가장 최근 줄과 그 단계를 돌린 횟수. */
export function latestByStep(checks: CardNewsCheck[]): Map<CheckStep, { latest: CardNewsCheck; runs: number }> {
  const out = new Map<CheckStep, { latest: CardNewsCheck; runs: number }>();
  for (const c of checks) {
    const cur = out.get(c.step);
    if (!cur) out.set(c.step, { latest: c, runs: 1 });
    else out.set(c.step, { latest: Date.parse(c.checkedAt) > Date.parse(cur.latest.checkedAt) ? c : cur.latest, runs: cur.runs + 1 });
  }
  return out;
}

// ── npm run card-news:check 인자 ──

export interface RecordArgs {
  episode: string;
  step: CheckStep;
  result: CheckResult;
  summary: string | null;
  /** 기록하지 않고 찍기만. */
  dryRun: boolean;
}

export const RECORD_USAGE =
  "사용법: npm run card-news:check -- --episode <박람회 slug>:<번호> --step <humanize|copy_lint|brand_review> (--result pass|fail | --exit-code <앞 명령의 종료 코드>) [--summary <한 줄>] [--dry-run]";

/**
 * 기록 명령 인자. --exit-code는 앞 명령(예: Roam-design `npm run copy -- --lint`)의 $?를 그대로 받아 0이면 통과, 아니면 걸림.
 * ig:publish가 남기는 단계(드라이런, 허락 문, 미리보기)는 여기서 받지 않는다(같은 단계를 두 길로 남기지 않는다).
 */
export function parseRecordArgs(argv: string[]): { ok: true; args: RecordArgs } | { ok: false; reason: string } {
  const a = argv.filter((x) => x !== "--");
  const one = (n: string) => {
    const i = a.indexOf(n);
    return i >= 0 ? a[i + 1] : undefined;
  };
  const episode = one("--episode");
  const step = one("--step");
  const resultArg = one("--result");
  const exitCode = one("--exit-code");
  if (!episode || !step) return { ok: false, reason: RECORD_USAGE };
  if (!isCheckStep(step) || !EXTERNAL_STEPS.includes(step))
    return { ok: false, reason: `--step은 ${EXTERNAL_STEPS.join(", ")} 가운데 하나예요. 드라이런, 허락 문, 미리보기, 게시는 ig:publish가 남겨요. 받은 값: ${step}` };
  if ((resultArg === undefined) === (exitCode === undefined)) return { ok: false, reason: "--result와 --exit-code 가운데 하나만 붙여요" };
  let result: CheckResult;
  if (resultArg !== undefined) {
    if (resultArg !== "pass" && resultArg !== "fail") return { ok: false, reason: `--result는 pass나 fail이에요. 받은 값: ${resultArg}` };
    result = resultArg;
  } else {
    if (!/^\d+$/.test(exitCode!)) return { ok: false, reason: `--exit-code는 숫자예요. 받은 값: ${exitCode}` };
    result = Number(exitCode) === 0 ? "pass" : "fail";
  }
  return { ok: true, args: { episode, step, result, summary: clipSummary(one("--summary")), dryRun: a.includes("--dry-run") } };
}
