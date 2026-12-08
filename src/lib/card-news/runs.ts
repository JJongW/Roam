// Roam-design 회차 원고(docs/content/engine/runs) → card-news.v1 편(0084). 2026-12-08 Ted PRD 인터뷰 10, 17.
// 원고를 읽어 드라이런으로 보여 주고, Ted가 확인한 뒤 --apply로 넣는다. 새 회차도 같은 규칙으로 읽는다.
//
// 읽는 곳(Roam-design, 읽기만):
//  - runs/<박람회 slug>/brief.json, runs/<박람회 slug>-NN-<이름>/brief.json: 편 하나(번호 NN은 brief.slug나 폴더 이름)
//    같은 폴더의 copy.json(카드 장 수), caption.txt(있는지만), review.json(판정)을 같이 본다.
//  - runs/<박람회 slug>/*plan*.md: 시리즈 편성표. 첫 칸이 "#"인 표 줄 하나가 편 하나(제안, 상태 planning).
//    편성표가 여럿이면 앞머리에 적힌 날짜(YYYY-MM-DD)가 가장 늦은 것 하나만 쓴다.
//  - brief.series가 지금 편성표가 아닌 옛 편성표를 가리키면 그 brief는 옛 원고로 보고 쓰지 않는다(드라이런에 알림).
// 원고만으로는 올림(posted)을 모른다. 그래서 원고가 정하는 상태는 planning(편성표, brief만)과 making(copy 있음) 둘뿐이고,
// DB에 이미 있는 편은 비어 있는 칸만 채우고 덮거나 지우지 않는다(guardAgainstCurrent). 헤더가 고치는 data/card-news/<slug>.json에 있는 편은 그 파일이 이긴다.
// 순수: 파일 읽기는 RunFiles(경로 → 글)로 받는다.
import type { CardNewsEpisode } from "@/lib/types";
import type { CardNewsFile, CardNewsFileEpisode } from "./schema";

export interface RunFiles {
  /** runs 바로 아래 폴더 이름들. */
  dirs: string[];
  /** runs 기준 상대 경로의 폴더 안 파일 이름들. 없으면 []. */
  list(dir: string): string[];
  /** runs 기준 상대 경로의 글. 없으면 null. */
  read(path: string): string | null;
}

export type EpisodeOrigin = "brief" | "plan" | "file";

export interface RunEpisode {
  episode: CardNewsFileEpisode;
  origin: EpisodeOrigin;
  /** 어디서 읽었나(runs 기준 경로). */
  source: string;
}

export interface RunRead {
  fair: string;
  /** 쓴 편성표(runs 기준 경로). 없으면 null. */
  plan: string | null;
  episodes: RunEpisode[];
  /** 드라이런에 찍을 알림(옛 원고, 못 읽은 줄, 번호 겹침 등). */
  notes: string[];
}

const TITLE_MAX = 80;
const NOTE_MAX = 500;
/** 날짜만 있고 시각이 없는 제안을 달력에 놓을 자리(KST). 시각을 정한 것이 아니라 note에 그렇게 적는다. */
export const TENTATIVE_TIME = "12:00";

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const plain = (s: string) =>
  s
    .replace(/\*\*|__|`/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

function json(files: RunFiles, path: string): Record<string, unknown> | null {
  const t = files.read(path);
  if (t === null) return null;
  try {
    const v = JSON.parse(t);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** "<박람회>-07-이름" → 7. 박람회 slug 바로 뒤 두 자리만 본다. */
export function episodeNoFromSlug(fair: string, slug: string): number | null {
  if (!slug.startsWith(`${fair}-`)) return null;
  const m = /^(\d{2})(?:-|$)/.exec(slug.slice(fair.length + 1));
  const no = m ? Number(m[1]) : 0;
  return no >= 1 ? no : null;
}

/** 편성표 앞머리(처음 10줄)의 첫 YYYY-MM-DD. 없으면 null. */
export function planWrittenDate(md: string): string | null {
  const m = /(\d{4}-\d{2}-\d{2})/.exec(md.split("\n").slice(0, 10).join("\n"));
  return m ? m[1] : null;
}

export interface PlanRow {
  no: number;
  title: string;
  /** 날짜 칸 원문. */
  when: string;
  plannedAt: string | null;
  /** 날짜 칸에 시각이 없어 TENTATIVE_TIME으로 놓았나. */
  tentative: boolean;
  slideCount: number | null;
  conditional: boolean;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

/** 날짜 칸 → 시각. "12.07(일)", "12-08(월)", "11.08(일) 20:00". 연도는 편성표를 쓴 해(월이 반년 넘게 앞이면 다음 해). */
export function planDate(cell: string, written: string | null): { plannedAt: string; tentative: boolean } | null {
  const d = /(?<!\d)(\d{1,2})[.\-/](\d{1,2})(?!\d)/.exec(cell);
  if (!d || !written) return null;
  const month = Number(d[1]);
  const day = Number(d[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const wy = Number(written.slice(0, 4));
  const wm = Number(written.slice(5, 7));
  const year = month < wm - 6 ? wy + 1 : wy;
  const t = /(?<!\d)(\d{1,2}):(\d{2})(?!\d)/.exec(cell);
  const hhmm = t ? `${t[1].padStart(2, "0")}:${t[2]}` : TENTATIVE_TIME;
  return { plannedAt: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${hhmm}:00+09:00`, tentative: !t };
}

/** 편 칸 → 제목. 굵은 글이 있으면 그것, 없으면 칸 전체(80자까지). */
function planTitle(cell: string): string {
  const bold = /\*\*([^*]+)\*\*/.exec(cell);
  const t = plain(bold ? bold[1] : cell).replace(/[:：]\s*$/, "");
  return clip(t, TITLE_MAX);
}

/**
 * 편성표의 표 줄. 머리 칸이 "#"인 첫 표만 읽는다. 날짜 칸은 머리에 "게시"나 "날짜"가 든 칸, 편 칸은 "편"이나 "무엇",
 * 장 수 칸은 "장 수". 번호 칸에 "조건부"가 있거나 날짜 칸에 "조건부"가 있으면 conditional.
 */
export function parsePlanTable(md: string): PlanRow[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const written = planWrittenDate(md);
  const start = lines.findIndex((l) => /^\s*\|/.test(l) && cells(l)[0] === "#");
  if (start < 0) return [];
  const head = cells(lines[start]);
  const col = (re: RegExp) => head.findIndex((h, i) => i > 0 && re.test(h));
  const whenCol = col(/게시|날짜/);
  const titleCol = col(/^(편|무엇)$/);
  const slideCol = col(/장\s*수/);
  if (titleCol < 0) return [];
  const rows: PlanRow[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!/^\s*\|/.test(line)) break;
    const c = cells(line);
    if (c.every((x) => /^:?-+:?$/.test(x))) continue;
    const m = /^(\d{1,2})\b/.exec(c[0] ?? "");
    if (!m) continue;
    const when = whenCol >= 0 ? plain(c[whenCol] ?? "") : "";
    const date = planDate(when, written);
    const slides = slideCol >= 0 ? /^(\d{1,2})$/.exec(plain(c[slideCol] ?? "")) : null;
    const slideCount = slides && Number(slides[1]) >= 1 && Number(slides[1]) <= 20 ? Number(slides[1]) : null;
    rows.push({
      no: Number(m[1]),
      title: planTitle(c[titleCol] ?? "") || `${Number(m[1])}편`,
      when,
      plannedAt: date?.plannedAt ?? null,
      tentative: date?.tentative ?? false,
      slideCount,
      conditional: /조건부/.test(c[0]) || /조건부/.test(when),
    });
  }
  return rows;
}

/** 폴더의 편성표 중 지금 것(앞머리 날짜가 가장 늦은 것, 같으면 이름 순 뒤). 표가 없는 글은 빼고. */
export function currentPlan(files: RunFiles, fair: string): { path: string; written: string | null; rows: PlanRow[] } | null {
  const plans = files
    .list(fair)
    .filter((n) => /plan/i.test(n) && n.endsWith(".md"))
    .map((n) => {
      const path = `${fair}/${n}`;
      const md = files.read(path) ?? "";
      return { path, written: planWrittenDate(md), rows: parsePlanTable(md) };
    })
    .filter((p) => p.rows.length > 0)
    .sort((a, b) => (a.written ?? "").localeCompare(b.written ?? "") || a.path.localeCompare(b.path));
  return plans.at(-1) ?? null;
}

function briefEpisode(files: RunFiles, dir: string, brief: Record<string, unknown>, no: number): CardNewsFileEpisode {
  const copy = json(files, `${dir}/copy.json`);
  const review = json(files, `${dir}/review.json`);
  const caption = files.read(`${dir}/caption.txt`);
  const cards = Array.isArray(copy?.cards) ? copy.cards.length : null;
  const planned = (brief.cards as { count?: unknown } | undefined)?.count;
  const slideCount = [cards, typeof planned === "number" ? planned : null].find((n) => typeof n === "number" && n >= 1 && n <= 20) ?? null;
  const publishAt = typeof brief.publishAt === "string" && INSTANT.test(brief.publishAt) && !Number.isNaN(Date.parse(brief.publishAt)) ? brief.publishAt : null;
  const title = clip(plain(String(brief.workingTitle ?? brief.slug ?? `${no}편`)), TITLE_MAX) || `${no}편`;
  const parts = ["brief", copy ? "copy" : null, caption !== null ? "캡션" : null, review ? `검토 ${String(review.verdict ?? "기록 없음")}` : null].filter(Boolean);
  const note = clip(`원고 runs/${dir}(${parts.join(", ")}). brief ${brief.approved === true ? "승인" : "승인 전"}${publishAt ? ", 올릴 시각은 brief publishAt" : ""}`, NOTE_MAX);
  return {
    no,
    title,
    status: copy ? "making" : "planning",
    slideCount,
    plannedAt: publishAt,
    note,
  };
}

function planEpisode(path: string, r: PlanRow): CardNewsFileEpisode {
  const bits = [
    `제안(Ted 승인 전) ${path}`,
    r.when ? `날짜 칸 "${clip(r.when, 80)}"` : "날짜 없음",
    r.tentative ? `시각 미정이라 달력 자리용 ${TENTATIVE_TIME}` : null,
    r.conditional ? "조건부" : null,
  ].filter(Boolean);
  return {
    no: r.no,
    title: r.title,
    status: "planning",
    slideCount: r.slideCount,
    plannedAt: r.plannedAt,
    ...(r.plannedAt && r.tentative ? { plannedTentative: true } : {}),
    note: clip(bits.join(". "), NOTE_MAX),
  };
}

/** 박람회 하나의 원고를 편으로 읽는다. 쓰지 않는다. */
export function readRunEpisodes(files: RunFiles, fair: string): RunRead {
  const notes: string[] = [];
  const plan = currentPlan(files, fair);
  const planName = plan?.path.split("/").pop() ?? null;
  const byNo = new Map<number, RunEpisode>();

  // brief: 박람회 폴더와 <박람회>-NN-* 폴더.
  const briefDirs = [fair, ...files.dirs.filter((d) => episodeNoFromSlug(fair, d) !== null).sort()];
  for (const dir of briefDirs) {
    const brief = json(files, `${dir}/brief.json`);
    if (!brief) continue;
    const no = episodeNoFromSlug(fair, String(brief.slug ?? "")) ?? episodeNoFromSlug(fair, dir);
    if (!no) {
      notes.push(`runs/${dir}/brief.json: 편 번호를 못 읽었어요(slug가 ${fair}-NN-로 시작하지 않아요). 쓰지 않아요`);
      continue;
    }
    const series = typeof brief.series === "string" ? brief.series : "";
    const ref = new RegExp(`runs/${fair.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/([^\\s)]+\\.md)`).exec(series)?.[1];
    if (ref && planName && ref !== planName) {
      notes.push(`runs/${dir}: 옛 편성표 ${ref}를 따르는 원고라 쓰지 않아요(지금 편성표 ${planName})`);
      continue;
    }
    if (byNo.has(no)) {
      notes.push(`runs/${dir}: ${no}편이 이미 ${byNo.get(no)!.source}에 있어요. 쓰지 않아요`);
      continue;
    }
    byNo.set(no, { episode: briefEpisode(files, dir, brief, no), origin: "brief", source: `runs/${dir}` });
  }

  for (const r of plan?.rows ?? []) {
    if (byNo.has(r.no)) {
      notes.push(`${plan!.path} ${r.no}행: 같은 번호 원고(${byNo.get(r.no)!.source})가 있어 원고를 써요`);
      continue;
    }
    if (!r.plannedAt) notes.push(`${plan!.path} ${r.no}행: 날짜를 못 읽어 올릴 시각을 비워요("${r.when}")`);
    byNo.set(r.no, { episode: planEpisode(`runs/${plan!.path}`, r), origin: "plan", source: `runs/${plan!.path}` });
  }

  return { fair, plan: plan ? `runs/${plan.path}` : null, episodes: [...byNo.values()].sort((a, b) => a.episode.no - b.episode.no), notes };
}

/**
 * 헤더가 고치는 data/card-news/<slug>.json과 합친다. 그 파일에 있는 편은 파일이 이기고(지금 npm run card-news와 같다),
 * 파일이 적지 않은 장 수와 올릴 시각만 원고로 채운다. 파일에 없는 편은 원고 그대로.
 */
export function mergeWithDataFile(run: RunEpisode[], file: CardNewsFile | null): RunEpisode[] {
  if (!file) return run;
  const out = new Map<number, RunEpisode>();
  for (const r of run) out.set(r.episode.no, r);
  for (const fe of file.episodes) {
    const r = out.get(fe.no)?.episode;
    const merged: CardNewsFileEpisode = { ...fe };
    // 원고 값이 있을 때만 채운다(null로 채우지 않는다).
    if (merged.slideCount === undefined && r?.slideCount != null) merged.slideCount = r.slideCount;
    if (merged.plannedAt === undefined && r?.plannedAt != null && fe.status !== "posted") {
      merged.plannedAt = r.plannedAt;
      if (r.plannedTentative) merged.plannedTentative = true;
    }
    out.set(fe.no, { episode: merged, origin: "file", source: `data/card-news/${file.slug}.json` });
  }
  return [...out.values()].sort((a, b) => a.episode.no - b.episode.no);
}

/**
 * 원고에서 온 편(brief, plan)이 DB에 이미 있으면 DB 칸을 덮거나 지우지 않는다(2026-12-09 #307 검증). 비어 있는 칸만 채운다.
 * - 제목, 상태: DB 그대로(사람이 콘텐츠 보드에서 바꿨을 수 있다).
 * - 올릴 시각, 장 수, 메모: DB가 비었고 원고에 값이 있을 때만. null로 덮지 않는다.
 * data 파일에서 온 편은 손대지 않는다(npm run card-news와 같은 규칙, 헤더가 정한 값).
 */
export function guardAgainstCurrent(
  eps: RunEpisode[],
  current: Pick<CardNewsEpisode, "no" | "title" | "status" | "slideCount" | "plannedAt" | "note">[],
): RunEpisode[] {
  return eps.map((r) => {
    const cur = current.find((c) => c.no === r.episode.no);
    if (!cur || r.origin === "file") return r;
    const e = r.episode;
    const next: CardNewsFileEpisode = { no: e.no, title: cur.title, status: cur.status };
    if (cur.plannedAt === null && e.plannedAt != null) {
      next.plannedAt = e.plannedAt;
      if (e.plannedTentative) next.plannedTentative = true;
    }
    if (cur.slideCount === null && e.slideCount != null) next.slideCount = e.slideCount;
    if (!cur.note && e.note != null) next.note = e.note;
    return { ...r, episode: next };
  });
}

/**
 * 이미 지난 날짜의 편성표 제안(DB에 아직 없는 편)은 기본으로 뺀다. includePast면 그대로 넣는다.
 * today는 KST YYYY-MM-DD.
 */
export function dropPastProposals(
  eps: RunEpisode[],
  current: Pick<CardNewsEpisode, "no">[],
  today: string,
  includePast = false,
): { kept: RunEpisode[]; past: RunEpisode[] } {
  const past = eps.filter(
    (r) =>
      r.origin === "plan" &&
      !current.some((c) => c.no === r.episode.no) &&
      !!r.episode.plannedAt &&
      new Date(Date.parse(r.episode.plannedAt) + 9 * 3_600_000).toISOString().slice(0, 10) < today,
  );
  return includePast ? { kept: eps, past } : { kept: eps.filter((r) => !past.includes(r)), past };
}

/**
 * Roam-design에서 커밋 안 된 원고 파일. porcelain은 `git status --porcelain --untracked-files=all`의 줄(레포 기준 경로),
 * used는 이번에 읽은 원고(레포 기준 경로, 폴더면 끝에 /). 폴더 안 파일과 같은 파일만 고른다.
 */
export function uncommittedSources(porcelain: string[], used: string[]): string[] {
  const paths = porcelain
    .map((l) => l.slice(3).trim())
    .map((p) => (p.includes(" -> ") ? p.split(" -> ")[1] : p))
    .map((p) => p.replace(/^"|"$/g, ""))
    .filter(Boolean);
  return [...new Set(paths.filter((p) => used.some((u) => (u.endsWith("/") ? p.startsWith(u) || `${p}/` === u : p === u))))].sort();
}

/** 원고 편 → card-news.v1 파일 모양(planCardNewsSync에 넣는다). */
export function toCardNewsFile(slug: string, exhibitionId: string, eps: RunEpisode[]): CardNewsFile {
  return { version: "card-news.v1", exhibitionId, slug, episodes: eps.map((r) => r.episode) };
}

const ORIGIN_LABEL: Record<EpisodeOrigin, string> = { brief: "원고", plan: "편성표 제안", file: "data 파일" };

/** 드라이런 머리: 편마다 어디서 왔는지. */
export function formatRunRead(read: RunRead, eps: RunEpisode[]): string[] {
  const out = [`${read.fair}: 편성표 ${read.plan ?? "없음"}, 편 ${eps.length}개`];
  for (const r of eps) {
    const e = r.episode;
    const when = e.plannedAt ? ` ${e.plannedAt.slice(0, 10)} ${e.plannedTentative ? "시각 미정" : e.plannedAt.slice(11, 16)}` : "";
    out.push(`  ${String(e.no).padStart(2, "0")} [${ORIGIN_LABEL[r.origin]}] ${e.title} (${e.status}${e.slideCount ? `, ${e.slideCount}장` : ""}${when}) ← ${r.source}`);
  }
  for (const n of read.notes) out.push(`  ! ${n}`);
  return out;
}
