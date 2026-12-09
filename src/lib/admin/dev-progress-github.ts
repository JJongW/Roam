// 개발 진행 화면의 GitHub 읽기(2026-12-08 PRD 인터뷰 15). 읽기(GET)만 한다. 응답은 5분 동안 같은 값을 쓴다(next revalidate 300).
// 토큰은 GITHUB_READ_TOKEN(기획과 결정과 같은 것). 값은 헤더에만 넣고 화면, 로그, 오류 문장에 남기지 않는다.
// 못 읽으면 던지지 않고 이유를 돌려준다. 이유는 어느 권한이 모자란지까지 적는다(Ted가 토큰에 켤 것).
import { DOC_REPOS, TOKEN_ENV, type DocRepo } from "@/lib/admin/decisions";
import type { CompareResult, GhPr, PrRef, ReviewInfo } from "@/lib/admin/dev-progress";

type Env = Record<string, string | undefined>;
/** notFound: 레포는 읽히는데 그 경로가 없음(권한 문제가 아님). 아직 안 만든 파일을 "없음"으로 보일 때 쓴다. */
export type Gh<T> = { ok: true; data: T } | { ok: false; reason: string; notFound?: boolean };

/** 토큰에 켤 권한 이름(세분화된 토큰 화면의 이름 그대로). */
export type GhPermission = "Pull requests" | "Commit statuses" | "Deployments" | "Contents" | "Checks";

export interface GhClient {
  get<T>(repo: DocRepo, path: string, perm: GhPermission, opts?: { raw?: boolean }): Promise<Gh<T>>;
}

export function githubClient(env: Env = process.env, fetchImpl: typeof fetch = fetch): GhClient {
  const token = env[TOKEN_ENV];
  return {
    async get<T>(repo: DocRepo, path: string, perm: GhPermission, opts: { raw?: boolean } = {}): Promise<Gh<T>> {
      const call = (p: string, raw = false) =>
        fetchImpl(`https://api.github.com/repos/${DOC_REPOS[repo].slug}${p}`, {
          headers: {
            accept: raw ? "application/vnd.github.raw" : "application/vnd.github+json",
            "x-github-api-version": "2022-11-28",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          next: { revalidate: 300 },
        } as RequestInit);
      try {
        const res = await call(path, opts.raw);
        if (!res.ok) {
          // 404는 "파일이 없음"과 "권한 없음"이 같은 모양이라 레포 자체가 읽히는지 한 번 더 본다(Metadata, 늘 켜져 있음).
          let repoReadable: boolean | null = null;
          if (res.status === 404 && token) repoReadable = await call("").then((r) => r.ok, () => null);
          const reason = reasonOf(res.status, repo, perm, !!token, res.headers.get("x-ratelimit-remaining"), { path, repoReadable });
          // 공개 레포는 토큰 없이도 404가 곧 없음이다.
          const notFound = res.status === 404 && (repoReadable === true || (!token && !DOC_REPOS[repo].private));
          return notFound ? { ok: false, reason, notFound } : { ok: false, reason };
        }
        return { ok: true, data: (opts.raw ? await res.text() : await res.json()) as T };
      } catch {
        return { ok: false, reason: "GitHub를 읽지 못했어요" };
      }
    },
  };
}

/** 상태 코드 → 이유. 토큰 값은 담지 않는다. */
export function reasonOf(
  status: number,
  repo: DocRepo,
  perm: GhPermission,
  hasToken: boolean,
  rateRemaining: string | null,
  notFound: { path: string; repoReadable: boolean | null } = { path: "", repoReadable: null },
): string {
  if (status === 429 || (status === 403 && rateRemaining === "0")) return "GitHub 읽기 한도에 걸렸어요. 잠시 뒤 다시 열어 주세요";
  if (!hasToken && (status === 401 || status === 403 || status === 404) && DOC_REPOS[repo].private)
    return `비공개 레포라 읽기 전용 토큰이 있어야 읽혀요: ${TOKEN_ENV}`;
  if (status === 401) return `토큰이 맞지 않아요: ${TOKEN_ENV}`;
  // 레포는 읽히는데 404면 권한이 아니라 정말 없는 것이다.
  if (status === 404 && notFound.repoReadable) {
    const file = /^\/contents\/([^?]+)/.exec(notFound.path);
    return file ? `파일이 ${DOC_REPOS[repo].ref}에 없어요: ${decodeURIComponent(file[1])}` : "찾지 못했어요";
  }
  // 세분화된 토큰에 권한이 없으면 403, 비공개 레포에서는 404로 오기도 한다.
  if (status === 403 || (status === 404 && DOC_REPOS[repo].private)) return `토큰에 권한이 없어요: ${perm}`;
  if (status === 404) return "찾지 못했어요";
  return `GitHub를 읽지 못했어요(${status})`;
}

interface ApiPr {
  number: number;
  title: string;
  html_url: string;
  state: "open" | "closed";
  created_at: string;
  merged_at: string | null;
  body: string | null;
}

const toPr = (repo: DocRepo, p: ApiPr): GhPr => ({
  repo,
  number: p.number,
  title: p.title,
  url: p.html_url,
  state: p.state === "open" ? "open" : p.merged_at ? "merged" : "closed",
  createdAt: p.created_at,
  mergedAt: p.merged_at,
  body: p.body ?? "",
});

/** 레포 하나의 열린 PR과 최근 닫힌 PR(기본 브랜치로). 두 번 부른다. */
export async function readRepoPrs(gh: GhClient, repo: DocRepo): Promise<Gh<GhPr[]>> {
  const base = encodeURIComponent(DOC_REPOS[repo].ref);
  const [open, closed] = await Promise.all([
    gh.get<ApiPr[]>(repo, `/pulls?state=open&base=${base}&per_page=50`, "Pull requests"),
    gh.get<ApiPr[]>(repo, `/pulls?state=closed&base=${base}&sort=updated&direction=desc&per_page=100`, "Pull requests"),
  ]);
  if (!open.ok) return open;
  if (!closed.ok) return closed;
  return { ok: true, data: [...open.data, ...closed.data].map((p) => toPr(repo, p)) };
}

export async function readPr(gh: GhClient, ref: PrRef): Promise<Gh<GhPr>> {
  const r = await gh.get<ApiPr>(ref.repo, `/pulls/${ref.number}`, "Pull requests");
  return r.ok ? { ok: true, data: toPr(ref.repo, r.data) } : r;
}

/** PR 리뷰 수와 가장 최근 리뷰 본문 첫 줄(검증 반복과 이유). 쓰다 만 리뷰(PENDING)는 세지 않는다. */
export async function readReviews(gh: GhClient, ref: PrRef): Promise<Gh<ReviewInfo>> {
  const r = await gh.get<{ state: string; body: string | null; submitted_at: string | null }[]>(
    ref.repo,
    `/pulls/${ref.number}/reviews?per_page=100`,
    "Pull requests",
  );
  if (!r.ok) return r;
  const done = r.data.filter((x) => x.state !== "PENDING").sort((a, b) => (a.submitted_at ?? "").localeCompare(b.submitted_at ?? ""));
  const withBody = done.filter((x) => x.body?.trim()).at(-1);
  const lastReason = withBody ? withBody.body!.trim().split("\n")[0].slice(0, 200) : null;
  return { ok: true, data: { count: done.length, lastReason } };
}

export interface Deploy {
  sha: string;
  createdAt: string;
  state: string;
  url: string | null;
}

/** Roam 운영 배포(Vercel이 GitHub deployments에 남김) 가장 최근 것과 그 결과. */
export async function readProductionDeploy(gh: GhClient): Promise<Gh<Deploy | null>> {
  const list = await gh.get<{ id: number; sha: string; created_at: string }[]>("roam", `/deployments?environment=Production&per_page=1`, "Deployments");
  if (!list.ok) return list;
  const d = list.data[0];
  if (!d) return { ok: true, data: null };
  const st = await gh.get<{ state: string; target_url: string | null; log_url?: string | null }[]>("roam", `/deployments/${d.id}/statuses?per_page=1`, "Deployments");
  if (!st.ok) return st;
  const s = st.data[0];
  return { ok: true, data: { sha: d.sha, createdAt: d.created_at, state: s?.state ?? "pending", url: s?.log_url ?? s?.target_url ?? null } };
}

export interface CheckFailure {
  repo: DocRepo;
  name: string;
  url: string | null;
}

/** 기본 브랜치 끝 커밋의 검사 결과. commit status(Vercel)와 check run(GitGuardian)을 따로 읽고, 못 읽은 쪽은 이유로. */
export async function readBranchChecks(gh: GhClient, repo: DocRepo): Promise<{ failures: CheckFailure[]; reasons: string[] }> {
  const ref = encodeURIComponent(DOC_REPOS[repo].ref);
  const [status, runs] = await Promise.all([
    gh.get<{ statuses: { state: string; context: string; target_url: string | null }[] }>(repo, `/commits/${ref}/status`, "Commit statuses"),
    gh.get<{ check_runs: { name: string; conclusion: string | null; html_url: string | null }[] }>(repo, `/commits/${ref}/check-runs?per_page=50`, "Checks"),
  ]);
  const failures: CheckFailure[] = [];
  const reasons: string[] = [];
  if (status.ok) {
    for (const s of status.data.statuses) if (s.state === "failure" || s.state === "error") failures.push({ repo, name: s.context, url: s.target_url });
  } else {
    reasons.push(`검사(commit status): ${status.reason}`);
  }
  if (runs.ok) {
    for (const c of runs.data.check_runs)
      if (c.conclusion === "failure" || c.conclusion === "timed_out" || c.conclusion === "action_required") failures.push({ repo, name: c.name, url: c.html_url });
  } else {
    // 세분화된 토큰은 check run 권한이 없을 수 있다(인터뷰 15 가설). 비공개 레포의 GitGuardian 칸은 그때 이유만 남는다.
    reasons.push(`검사(check run): ${runs.reason}`);
  }
  return { failures, reasons };
}

/** 실행본 커밋과 Roam main 비교. */
export async function readCompare(gh: GhClient, base: string): Promise<Gh<CompareResult>> {
  const r = await gh.get<{ status: string; ahead_by: number; commits?: { sha: string; commit: { message: string } }[]; files?: { filename: string }[] }>(
    "roam",
    `/compare/${encodeURIComponent(base)}...${encodeURIComponent(DOC_REPOS.roam.ref)}?per_page=100`,
    "Contents",
  );
  if (!r.ok) return r;
  return {
    ok: true,
    data: {
      status: r.data.status,
      aheadBy: r.data.ahead_by,
      commits: (r.data.commits ?? []).map((c) => ({ sha: c.sha, message: c.commit.message })),
      files: r.data.files ?? [],
    },
  };
}

/** PR 하나가 worker/를 고쳤나. */
export async function prTouchesWorker(gh: GhClient, number: number): Promise<Gh<boolean>> {
  const r = await gh.get<{ filename: string }[]>("roam", `/pulls/${number}/files?per_page=100`, "Pull requests");
  return r.ok ? { ok: true, data: r.data.some((f) => f.filename.startsWith("worker/")) } : r;
}
