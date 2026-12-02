// 소식참새 메시지 틀. 순수 — 틀에 사실만 채운다(LLM, 인사말, 이모지 나열, 감탄 없음).
//
//   *12월 2일 소식: PR 5건, 결정 2건, iOS 빌드 1건*
//   어제 소식: 확인함
//   *웹(Roam)*
//   - #251 슬랙 봇 다섯 클라이언트와 점검비버 1차: 새 워크스페이스 #어드민에 어드민 현황을 10분마다 보내요
//   *디자인(Roam-design)*
//   *iOS*
//   - TestFlight 1.0.1 (7) 올라감
//   *인계 현황*
//   *결정*
//   - 슬랙 봇 다섯과 점검비버(12/2, 웹)
//
// 아무 소식이 없으면 null(보내지 않는다). 읽지 못한 칸은 "읽지 못했어요"로 남긴다.
import { cleanTitle, prSummary } from "./body";

export type RepoKey = "roam" | "design" | "ios";

export const REPOS: Record<RepoKey, { slug: string; label: string; short: string; bases: string[] }> = {
  roam: { slug: "JJongW/Roam", label: "웹(Roam)", short: "웹", bases: ["main"] },
  design: { slug: "JJongW/Roam-design", label: "디자인(Roam-design)", short: "디자인", bases: ["master"] },
  ios: { slug: "JJongW/Roam-ios", label: "iOS", short: "iOS", bases: ["dev", "main"] },
};
export const REPO_KEYS = Object.keys(REPOS) as RepoKey[];

export interface MergedPr {
  repo: RepoKey;
  number: number;
  title: string;
  body: string | null;
  url: string;
  mergedAt: string;
  base: string;
}

export interface NewDecision {
  repo: RepoKey;
  path: string;
  title: string;
  lead: string | null;
  /** 파일 이름의 날짜(YYYY-MM-DD) 또는 머지 날짜. */
  date: string;
  /** 이 문서를 들여온 PR의 머지 시각(ISO). 제목 날짜를 실린 항목으로 정할 때 쓴다. */
  mergedAt: string;
}

export interface TestflightBuild {
  id: string;
  version: string | null;
  build: string;
  uploadedAt: string;
}

/** 칸 하나의 결과. 읽지 못했으면 failed. */
export type Section<T> = { ok: true; items: T[] } | { ok: false };

export interface ChamsaeInput {
  dateLabel: string;
  ackLine: string | null;
  prs: Record<RepoKey, Section<MergedPr>>;
  decisions: Section<NewDecision>;
  handoff: Section<string>;
  /** 키가 없어 건너뛴 칸은 null(메시지에 싣지 않는다). */
  builds: Section<TestflightBuild> | null;
}

/** 칸마다 줄이 이보다 많으면 접는다. 빠진 기간을 묶은 날 메시지가 너무 길어지지 않게. */
export const SECTION_MAX = 15;

const FAILED = "- 읽지 못했어요";

/** 이미 엔티티로 들어온 글자. GitHub 본문에 `&amp;`처럼 적혀 있으면 화면(PR 페이지)에는 `&`로 보인다. */
const ENTITY = /&(amp|lt|gt|quot|#39|#x27);/gi;
const ENTITY_CHAR: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#x27": "'" };

/**
 * 슬랙 mrkdwn에서 뜻이 있는 글자(&, <, >)를 정확히 한 번 바꾼다.
 * 원문에 이미 엔티티(`&amp;`)가 있으면 먼저 글자로 되돌린 뒤 바꾼다. 안 그러면 `&amp;amp;`가 되어 슬랙에 `&amp;`가 그대로 보인다.
 * 되돌리기는 한 번만 훑는다(`&amp;lt;` → `&lt;` 글자 그대로 → `&amp;lt;`). 같은 글에 두 번 불러도 결과가 같다.
 */
export function escapeSlack(s: string): string {
  return s
    .replace(ENTITY, (_, name: string) => ENTITY_CHAR[name.toLowerCase()])
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function md(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${m}/${d}`;
}

export function prLine(pr: MergedPr): string {
  const title = cleanTitle(pr.title);
  const summary = prSummary(pr.body, pr.title);
  const base = pr.repo === "ios" && pr.base === "main" ? " (main)" : "";
  const head = `<${pr.url}|#${pr.number}> ${escapeSlack(title)}${base}`;
  return summary ? `- ${head}: ${escapeSlack(summary)}` : `- ${head}`;
}

function fold(lines: string[]): string[] {
  if (lines.length <= SECTION_MAX) return lines;
  return [...lines.slice(0, SECTION_MAX), `- 그 밖에 ${lines.length - SECTION_MAX}건`];
}

const count = <T>(s: Section<T> | null) => (s && s.ok ? s.items.length : 0);

/**
 * 실린 항목의 실제 시각: PR 머지, 결정 문서를 들여온 PR 머지, TestFlight 업로드. 제목 날짜는 이것으로 정한다.
 * 인계 현황 줄은 시각이 없어 넣지 않는다.
 */
export function newsTimes(input: Pick<ChamsaeInput, "prs" | "decisions" | "builds">): string[] {
  const out: string[] = [];
  for (const k of REPO_KEYS) {
    const s = input.prs[k];
    if (s.ok) out.push(...s.items.map((p) => p.mergedAt));
  }
  if (input.decisions.ok) out.push(...input.decisions.items.map((d) => d.mergedAt));
  if (input.builds?.ok) out.push(...input.builds.items.map((b) => b.uploadedAt));
  return out;
}

export function formatChamsae(input: ChamsaeInput): string | null {
  const prCount = REPO_KEYS.reduce((n, k) => n + count(input.prs[k]), 0);
  const decisionCount = count(input.decisions);
  const buildCount = count(input.builds);
  const handoffCount = count(input.handoff);
  if (prCount + decisionCount + buildCount + handoffCount === 0) return null;

  const tally = [
    prCount && `PR ${prCount}건`,
    decisionCount && `결정 ${decisionCount}건`,
    buildCount && `iOS 빌드 ${buildCount}건`,
    handoffCount && `인계 현황 ${handoffCount}줄`,
  ].filter(Boolean);
  const out: string[] = [`*${input.dateLabel} 소식: ${tally.join(", ")}*`];
  if (input.ackLine) out.push(input.ackLine);

  for (const k of REPO_KEYS) {
    const s = input.prs[k];
    const lines: string[] = s.ok ? s.items.map(prLine) : [FAILED];
    if (k === "ios" && input.builds) {
      if (input.builds.ok) {
        for (const b of input.builds.items) {
          lines.push(`- TestFlight ${b.version ? `${escapeSlack(b.version)} ` : ""}(${escapeSlack(b.build)}) 올라감`);
        }
      } else {
        lines.push("- TestFlight 빌드를 읽지 못했어요");
      }
    }
    if (!lines.length) continue;
    out.push(`*${REPOS[k].label}*`, ...fold(lines));
  }

  if (!input.handoff.ok) out.push("*인계 현황*", FAILED);
  else if (input.handoff.items.length) out.push("*인계 현황*", ...fold(input.handoff.items.map((r) => `- ${escapeSlack(r)}`)));

  if (!input.decisions.ok) out.push("*결정*", FAILED);
  else if (input.decisions.items.length) {
    out.push(
      "*결정*",
      ...fold(
        input.decisions.items.map((d) => {
          const tag = `(${md(d.date)}, ${REPOS[d.repo].short})`;
          return `- ${escapeSlack(d.title)}${tag}${d.lead ? `: ${escapeSlack(d.lead)}` : ""}`;
        }),
      ),
    );
  }
  return out.join("\n");
}
