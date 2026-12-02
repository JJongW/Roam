// 소식참새가 GitHub에서 읽는 것: 머지된 PR, 그 PR로 새로 들어온 결정 문서, 인계 현황판의 바뀐 줄.
// 맥의 `gh` CLI로 읽기만 한다(쓰는 명령은 부르지 않는다). gh 실행은 인자로 받아 테스트에서 바꾼다.
//
// 허용한 출처 밖은 읽지 않는다(결정 문서 "허용한 출처"). 여기서 여는 경로는 세 가지뿐이다:
// - pulls(머지된 PR 목록과 바뀐 파일 이름)
// - docs/decisions/ 아래 새 .md 파일
// - Roam-design docs/product/handoff.md
import { decisionHead } from "./body";
import { changedHandoffRows } from "./handoff";
import { REPOS, REPO_KEYS, type MergedPr, type NewDecision, type RepoKey, type Section } from "./format";

/** gh 인자 → 표준 출력. 실패하면 던진다. */
export type GhRun = (args: string[]) => Promise<string>;

export const DECISIONS_DIR = "docs/decisions/";
export const HANDOFF_REPO = REPOS.design.slug;
export const HANDOFF_PATH = "docs/product/handoff.md";

/** 열어도 되는 경로인가. 이 밖의 파일 내용은 읽지 않는다. */
export function allowedContentPath(repo: string, path: string): boolean {
  if (path.includes("..")) return false;
  if (path.startsWith(DECISIONS_DIR) && path.endsWith(".md") && !path.slice(DECISIONS_DIR.length).includes("/")) return true;
  return repo === HANDOFF_REPO && path === HANDOFF_PATH;
}

const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

async function readContent(gh: GhRun, repo: string, path: string, ref: string): Promise<string> {
  if (!allowedContentPath(repo, path)) throw new Error(`허용하지 않은 경로: ${repo} ${path}`);
  return gh(["api", "-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`]);
}

interface GhPr {
  number: number;
  title: string;
  body: string | null;
  url: string;
  mergedAt: string;
  baseRefName: string;
  mergeCommit: { oid: string } | null;
}

/** 한 레포, 한 기본 브랜치에서 since 뒤에 머지된 PR(머지 순). */
export async function mergedPrs(gh: GhRun, repo: RepoKey, base: string, since: string): Promise<(MergedPr & { mergeSha: string | null })[]> {
  const out = await gh([
    "pr",
    "list",
    "--repo",
    REPOS[repo].slug,
    "--state",
    "merged",
    "--base",
    base,
    // 검색은 날짜 단위라 하루 넉넉히 받고 시각으로 다시 거른다.
    "--search",
    `merged:>=${since.slice(0, 10)}`,
    "--limit",
    "100",
    "--json",
    "number,title,body,url,mergedAt,baseRefName,mergeCommit",
  ]);
  const prs = JSON.parse(out) as GhPr[];
  return prs
    .filter((p) => p.mergedAt && Date.parse(p.mergedAt) > Date.parse(since))
    .sort((a, b) => a.mergedAt.localeCompare(b.mergedAt))
    .map((p) => ({
      repo,
      number: p.number,
      title: p.title,
      body: p.body,
      url: p.url,
      mergedAt: p.mergedAt,
      base: p.baseRefName,
      mergeSha: p.mergeCommit?.oid ?? null,
    }));
}

/** PR로 새로 들어온(added) 결정 문서 경로. */
export async function addedDecisionPaths(gh: GhRun, repo: RepoKey, number: number): Promise<string[]> {
  const out = await gh(["api", "--paginate", `repos/${REPOS[repo].slug}/pulls/${number}/files?per_page=100`, "--jq", '.[] | select(.status == "added") | .filename']);
  return out
    .split("\n")
    .map((s) => s.trim())
    .filter((p) => p && allowedContentPath(REPOS[repo].slug, p) && p.startsWith(DECISIONS_DIR));
}

export async function readDecision(gh: GhRun, repo: RepoKey, path: string, ref: string, mergedAt: string): Promise<NewDecision> {
  const text = await readContent(gh, REPOS[repo].slug, path, ref);
  const head = decisionHead(text);
  const file = path.slice(DECISIONS_DIR.length);
  const dated = /^(\d{4}-\d{2}-\d{2})/.exec(file);
  const fallbackTitle = file.replace(/\.md$/, "").replace(/^\d{4}-\d{2}-\d{2}[_-]?/, "").replace(/[-_]/g, " ");
  return { repo, path, title: head.title ?? fallbackTitle, lead: head.lead, date: dated ? dated[1] : mergedAt.slice(0, 10), mergedAt };
}

/**
 * 인계 현황판에서 since 뒤에 바뀐 표 줄. since 뒤 커밋이 없으면 빈 목록.
 * 비교 기준은 since 전 마지막 커밋의 파일, 지금은 master 끝의 파일이다.
 */
export async function handoffChanges(gh: GhRun, since: string): Promise<string[]> {
  const commits = (q: string) =>
    gh(["api", `repos/${HANDOFF_REPO}/commits?path=${encodeURIComponent(HANDOFF_PATH)}&sha=master&per_page=1&${q}`, "--jq", ".[].sha"]).then((s) =>
      s.trim(),
    );
  const after = await commits(`since=${encodeURIComponent(since)}`);
  if (!after) return [];
  const before = await commits(`until=${encodeURIComponent(since)}`);
  const now = await readContent(gh, HANDOFF_REPO, HANDOFF_PATH, "master");
  const then = before ? await readContent(gh, HANDOFF_REPO, HANDOFF_PATH, before) : null;
  return changedHandoffRows(then, now);
}

export interface GithubNews {
  prs: Record<RepoKey, Section<MergedPr>>;
  decisions: Section<NewDecision>;
  handoff: Section<string>;
  /** 모든 칸을 읽었나. 아니면 읽기 구간을 넘기지 않는다. */
  complete: boolean;
}

/**
 * 세 레포를 읽는다. 칸 하나가 실패해도 나머지는 간다. 이미 보낸 것(sent)은 뺀다.
 * 결정 문서는 같은 경로가 dev와 main 두 번 들어와도(iOS) 한 번만.
 */
export async function readGithubNews(
  gh: GhRun,
  since: string,
  sent: Set<string>,
  log: (msg: string, extra?: Record<string, unknown>) => void,
): Promise<GithubNews> {
  let complete = true;
  const prs = {} as Record<RepoKey, Section<MergedPr>>;
  const decisions: NewDecision[] = [];
  let decisionsOk = true;
  const seenDecision = new Set<string>();

  for (const repo of REPO_KEYS) {
    try {
      const items: MergedPr[] = [];
      for (const base of REPOS[repo].bases) {
        for (const pr of await mergedPrs(gh, repo, base, since)) {
          const { mergeSha, ...rest } = pr;
          if (!sent.has(prKey(rest))) items.push(rest);
          try {
            for (const path of await addedDecisionPaths(gh, repo, pr.number)) {
              const key = decisionKey(repo, path);
              if (sent.has(key) || seenDecision.has(key)) continue;
              seenDecision.add(key);
              decisions.push(await readDecision(gh, repo, path, mergeSha ?? REPOS[repo].bases[0], pr.mergedAt));
            }
          } catch (e) {
            decisionsOk = false;
            complete = false;
            log("결정 문서를 읽지 못했어요", { repo, pr: pr.number, error: errText(e) });
          }
        }
      }
      prs[repo] = { ok: true, items };
    } catch (e) {
      prs[repo] = { ok: false };
      complete = false;
      log("머지된 PR을 읽지 못했어요", { repo, error: errText(e) });
    }
  }

  let handoff: Section<string>;
  try {
    handoff = { ok: true, items: (await handoffChanges(gh, since)).filter((r) => !sent.has(handoffKey(r))) };
  } catch (e) {
    handoff = { ok: false };
    complete = false;
    log("인계 현황을 읽지 못했어요", { error: errText(e) });
  }

  return { prs, decisions: decisionsOk || decisions.length ? { ok: true, items: decisions } : { ok: false }, handoff, complete };
}

export const prKey = (p: Pick<MergedPr, "repo" | "number">) => `${p.repo}#${p.number}`;
export const decisionKey = (repo: RepoKey, path: string) => `${repo}:${path}`;
export const handoffKey = (row: string) => `handoff:${row}`;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
