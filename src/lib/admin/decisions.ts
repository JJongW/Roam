// 관리자 > 기획과 결정(2026-12-07 PRD 인터뷰 12, 시안 A). 레포가 원본이고 관리자는 읽기만 한다.
//
// 읽는 곳은 소식참새(lib/chamsae/github.ts)처럼 머지된 기본 브랜치의 정해진 폴더뿐이다.
// - Roam main, Roam-design master, Roam-ios dev의 docs/decisions/ 바로 아래 .md
// - Roam-design master의 docs/product/ 바로 아래 .md(PRD와 Plan, 인계 현황판 handoff.md)
// 서버에는 gh가 없어서 GitHub REST(contents API)를 fetch로 읽는다. 비공개 레포는 읽기 전용 토큰(GITHUB_READ_TOKEN)이 있어야 한다.
// 목록은 폴더당 한 번만 부르고(제목과 날짜는 파일 이름에서), 본문은 고른 문서 하나만 읽는다.

export type DocRepo = "roam" | "design" | "ios";
export type DocKind = "decision" | "product" | "handoff";

export const DOC_REPOS: Record<DocRepo, { slug: string; label: string; ref: string; private: boolean }> = {
  roam: { slug: "JJongW/Roam", label: "Roam", ref: "main", private: false },
  design: { slug: "JJongW/Roam-design", label: "Roam-design", ref: "master", private: true },
  ios: { slug: "JJongW/Roam-ios", label: "Roam-ios", ref: "dev", private: true },
};
export const DOC_REPO_KEYS = Object.keys(DOC_REPOS) as DocRepo[];

/** 폴더 하나. 이 밖은 읽지 않는다. */
export const DOC_SOURCES: { repo: DocRepo; dir: string; kind: DocKind }[] = [
  { repo: "design", dir: "docs/decisions", kind: "decision" },
  { repo: "roam", dir: "docs/decisions", kind: "decision" },
  { repo: "ios", dir: "docs/decisions", kind: "decision" },
  { repo: "design", dir: "docs/product", kind: "product" },
];
export const HANDOFF_PATH = "docs/product/handoff.md";
export const TOKEN_ENV = "GITHUB_READ_TOKEN";

export interface DocItem {
  repo: DocRepo;
  kind: DocKind;
  path: string;
  title: string;
  /** 파일 이름 앞 YYYY-MM-DD. 없으면 null(날짜순에서 뒤로). */
  date: string | null;
}

export interface SourceResult {
  repo: DocRepo;
  dir: string;
  ok: boolean;
  reason?: string;
}

/** 열어도 되는 경로인가. DOC_SOURCES 폴더 바로 아래 .md만. */
export function allowedDocPath(repo: DocRepo, path: string): boolean {
  if (path.includes("..") || !path.endsWith(".md")) return false;
  return DOC_SOURCES.some((s) => s.repo === repo && path.startsWith(`${s.dir}/`) && !path.slice(s.dir.length + 1).includes("/"));
}

/** 파일 이름 → 제목과 날짜. "2026-12-07_관리자-개편-1단계.md" → "관리자 개편 1단계", 2026-12-07. */
export function docFromName(repo: DocRepo, kind: DocKind, path: string): DocItem {
  const file = path.split("/").pop()!.replace(/\.md$/, "");
  const m = /^(\d{4}-\d{2}-\d{2})[_-]?(.*)$/.exec(file);
  const date = m ? m[1] : null;
  const rest = (m ? m[2] : file).replace(/[-_]+/g, " ").trim() || file;
  const isHandoff = repo === "design" && path === HANDOFF_PATH;
  return { repo, kind: isHandoff ? "handoff" : kind, path, title: isHandoff ? "인계 현황판" : rest, date };
}

export type DocFilter = "all" | DocRepo | "product" | "handoff";
export const DOC_FILTERS: { key: DocFilter; label: string }[] = [
  { key: "all", label: "모든 레포" },
  { key: "design", label: "Roam-design" },
  { key: "roam", label: "Roam" },
  { key: "ios", label: "Roam-ios" },
  { key: "product", label: "PRD와 Plan" },
  { key: "handoff", label: "인계 현황판" },
];

export function matchesDoc(d: DocItem, f: DocFilter, q: string): boolean {
  const byFilter =
    f === "all" ? true : f === "product" ? d.kind === "product" : f === "handoff" ? d.kind === "handoff" : d.repo === f && d.kind === "decision";
  const k = q.trim().toLowerCase().replace(/\s+/g, "");
  return byFilter && (!k || d.title.toLowerCase().replace(/\s+/g, "").includes(k) || d.path.toLowerCase().includes(k));
}

export function countDocs(docs: DocItem[]): Record<DocFilter, number> {
  return Object.fromEntries(DOC_FILTERS.map((f) => [f.key, docs.filter((d) => matchesDoc(d, f.key, "")).length])) as Record<DocFilter, number>;
}

/** 날짜순(최근 먼저), 날짜 없는 문서는 뒤로, 같으면 제목 순. */
export function sortDocs(docs: DocItem[]): DocItem[] {
  return [...docs].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.title.localeCompare(b.title));
}

export const docKey = (d: Pick<DocItem, "repo" | "path">) => `${d.repo}:${d.path}`;
export const githubUrl = (d: Pick<DocItem, "repo" | "path">) =>
  `https://github.com/${DOC_REPOS[d.repo].slug}/blob/${DOC_REPOS[d.repo].ref}/${d.path.split("/").map(encodeURIComponent).join("/")}`;

/**
 * 미리보기: 첫 제목(# ...)과 첫 문단. 제목 줄, 빈 줄, 표, 코드 블록은 건너뛰고, 기울임 한 줄(_제정: ..._)도 첫 문단으로 친다.
 */
export function previewOf(md: string): { heading: string | null; paragraph: string | null } {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const h = lines.find((l) => /^#\s+/.test(l));
  let inCode = false;
  const para: string[] = [];
  for (const l of lines) {
    if (/^```/.test(l)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (/^#{1,6}\s/.test(l) || /^\|/.test(l) || /^---\s*$/.test(l)) {
      if (para.length) break;
      continue;
    }
    if (!l.trim()) {
      if (para.length) break;
      continue;
    }
    para.push(l.trim());
  }
  return { heading: h ? h.replace(/^#\s+/, "").trim() : null, paragraph: para.length ? para.join(" ").slice(0, 600) : null };
}

type Env = Record<string, string | undefined>;

function headers(env: Env, raw: boolean): HeadersInit {
  const token = env[TOKEN_ENV];
  return {
    accept: raw ? "application/vnd.github.raw" : "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

const contentsUrl = (repo: DocRepo, path: string) =>
  `https://api.github.com/repos/${DOC_REPOS[repo].slug}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(DOC_REPOS[repo].ref)}`;

/** 상태 코드 → 이유. 토큰 값은 담지 않는다. */
function reasonOf(status: number, repo: DocRepo, env: Env): string {
  if ((status === 404 || status === 401 || status === 403) && DOC_REPOS[repo].private && !env[TOKEN_ENV])
    return `비공개 레포라 읽기 전용 토큰이 있어야 읽혀요: ${TOKEN_ENV}`;
  if (status === 403 || status === 429) return "GitHub 읽기 한도에 걸렸어요. 잠시 뒤 다시 열어 주세요";
  if (status === 401) return `토큰이 맞지 않아요: ${TOKEN_ENV}`;
  if (status === 404) return "폴더를 찾지 못했어요";
  return `GitHub를 읽지 못했어요(${status})`;
}

/** 폴더들의 문서 목록. 폴더마다 contents API 한 번. 5분 동안 같은 응답을 쓴다. */
export async function listDocs(env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<{ docs: DocItem[]; sources: SourceResult[] }> {
  const results = await Promise.all(
    DOC_SOURCES.map(async (s) => {
      try {
        const res = await fetchImpl(contentsUrl(s.repo, s.dir), { headers: headers(env, false), next: { revalidate: 300 } } as RequestInit);
        if (!res.ok) return { source: { repo: s.repo, dir: s.dir, ok: false, reason: reasonOf(res.status, s.repo, env) }, docs: [] };
        const list = (await res.json()) as { type: string; path: string }[];
        const docs = list
          .filter((f) => f.type === "file" && allowedDocPath(s.repo, f.path))
          .map((f) => docFromName(s.repo, s.kind, f.path));
        return { source: { repo: s.repo, dir: s.dir, ok: true }, docs };
      } catch {
        return { source: { repo: s.repo, dir: s.dir, ok: false, reason: "GitHub를 읽지 못했어요" }, docs: [] };
      }
    }),
  );
  return { docs: sortDocs(results.flatMap((r) => r.docs)), sources: results.map((r) => r.source) };
}

/** 고른 문서 하나의 본문. 허용 경로 밖은 읽지 않는다. */
export async function readDoc(repo: DocRepo, path: string, env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (!allowedDocPath(repo, path)) return null;
  try {
    const res = await fetchImpl(contentsUrl(repo, path), { headers: headers(env, true), next: { revalidate: 300 } } as RequestInit);
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}
