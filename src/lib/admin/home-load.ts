import "server-only";
import { isPostedEpisode } from "@/lib/card-news/approval";
import type { Repository } from "@/lib/repositories/types";
import { withRunMemo } from "@/lib/repositories/read-memo";
import type { BoothListItem, Exhibition } from "@/lib/types";
import type { BoardRow } from "@/lib/brands/board";
import { ANSWERED_STATUSES } from "@/lib/brands/contact";
import { loadContactBoard } from "@/lib/brands/board-load";
import { loadAdminToday } from "@/lib/admin/today-load";
import { needsAction, type QueueCount, type TodayItem } from "@/lib/admin/today";
import { METRIC_EVENTS } from "@/lib/owl/events";
import { kstToday } from "@/lib/tokki/dates";
import {
  addDaysISO,
  buildFairCards,
  buildWarnings,
  weekDeadlines,
  type FairCardView,
  type WeekDeadlines,
  type FairScheduleInput,
  type ScheduleWarning,
} from "@/lib/admin/fair-schedule";

/**
 * 승인 대기에 싣는 큐. 지금 관리자에 실제로 있는 "사람이 보고 넘겨야 하는" 화면만이다.
 * 연락 할 일, 오류, 데이터 이슈는 승인이 아니라 "그 밖에 볼 것" 한 줄로 둔다.
 */
const APPROVAL_KEYS = ["articles", "brandLinks", "drafts", "verify", "intake"] as const;

export interface ApprovalRow {
  key: string;
  label: string;
  hint: string;
  href: string;
  count: QueueCount;
}

export interface AdminHome {
  today: string;
  warnings: ScheduleWarning[];
  fairs: FairCardView[];
  week: WeekDeadlines;
  approvals: ApprovalRow[];
  /** 승인은 아니지만 할 일이 있는 큐(연락 할 일, 오류, 데이터 이슈). */
  others: TodayItem[];
  /** 카드뉴스 편 표를 못 읽었으면 그 까닭(0084 적용 전 등). */
  cardNewsError: string | null;
}

/** 답과 허락은 연락 보드 머리 숫자와 같은 셈(contact-board.tsx). */
const ANSWERED = new Set<string>(ANSWERED_STATUSES);
const GRANTED = new Set(["granted", "partial"]);
/** 보드 줄 sentAt 가운데 가장 이른 날(KST). 시각이 붙은 값은 한국 날짜로 바꾼다. */
function firstSentOn(rows: BoardRow[]): string | null {
  const days = rows
    .map((r) => r.sentAt)
    .filter((v): v is string => !!v)
    .map((v) => (v.length > 10 ? kstToday(Date.parse(v)) : v));
  return days.length ? days.sort()[0] : null;
}

function contactFacts(rows: BoardRow[]) {
  return {
    sent: rows.filter((r) => r.status !== "not-sent").length,
    total: rows.length,
    answered: rows.filter((r) => ANSWERED.has(r.status)).length,
    granted: rows.filter((r) => GRANTED.has(r.status)).length,
    firstSentOn: firstSentOn(rows),
  };
}

/** 인입 대기 줄(today-load가 "행사 이름: 종류"로 준다. 옛 모양 "slug: 종류"도 이름으로 바꾼다)을 행사마다 한 줄로 묶는다. */
export function intakeLines(notes: string[], exhibitions: Pick<Exhibition, "slug" | "name">[]): string[] {
  const nameOf = new Map(exhibitions.map((e) => [e.slug, e.name]));
  const byFair = new Map<string, string[]>();
  for (const n of notes) {
    const at = n.indexOf(": ");
    const slug = at < 0 ? n : n.slice(0, at);
    const kind = at < 0 ? "" : n.slice(at + 2);
    const name = nameOf.get(slug) ?? slug;
    byFair.set(name, [...(byFair.get(name) ?? []), ...(kind ? [kind] : [])]);
  }
  return [...byFair].map(([name, kinds]) => (kinds.length ? `${name}: ${kinds.join(", ")}` : name));
}

/** 지도 연 사람을 셀 때 개막 몇 날 전부터 읽나. 지도는 행사를 등록한 뒤에야 열 수 있다. */
const MAP_LOOKBACK_DAYS = 60;

async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

/**
 * 지도 연 사람: 그 행사에 map_load_result를 보낸 기기 수(웹과 iOS 합). 지표부엉이와 같은 정의(lib/owl/metrics.ts).
 * 기록이 0건이거나 못 읽었으면 null("—"). 0을 숫자로 보이지 않는다. 아직 열린 적이 없다는 뜻인지 기록이 안 들어온 것인지
 * 홈에서는 가를 수 없어서다.
 */
async function countMapOpen(repo: Repository, fair: Exhibition, today: string): Promise<number | null> {
  const from = new Date(`${addDaysISO(fair.startDate, -MAP_LOOKBACK_DAYS)}T00:00:00+09:00`).toISOString();
  const to = new Date(`${addDaysISO(today, 1)}T00:00:00+09:00`).toISOString();
  const rows = await orNull(repo.listAppEventStats(from, to, { exhibitionId: fair.id }));
  if (!rows) return null;
  const devices = new Set<string>();
  for (const e of rows) {
    if (e.name !== METRIC_EVENTS.mapOpen) continue;
    const key = e.anonId ?? (e.userId ? `u:${e.userId}` : null);
    if (key) devices.add(key);
  }
  return devices.size > 0 ? devices.size : null;
}

/**
 * 관리자 홈 A(2026-12-07 Ted): 경고 줄 → 다가오는 행사 진행 → 승인 대기.
 * 숫자는 각 화면이 부르는 함수를 그대로 부른다(연락 보드 loadContactBoard, 카드뉴스 편 listCardNewsEpisodes,
 * 큐는 loadAdminToday). 못 읽은 칸은 0이 아니라 "기록 없음"이나 "—"로 보인다.
 */
export async function loadAdminHome(
  baseRepo: Repository,
  input: { exhibitions: Exhibition[]; today: string; floorplanSlugs: Set<string> },
): Promise<AdminHome> {
  // 아래 loadAdminToday와 같은 겉감을 나눠 써서 연락 보드, 부스 목록, 브랜드 그래프를 한 번씩만 읽는다(read-memo.ts).
  const repo = withRunMemo(baseRepo);
  const { exhibitions, today, floorplanSlugs } = input;
  const notEnded = exhibitions.filter((e) => (e.endDate || e.startDate).slice(0, 10) >= today);

  let cardNewsError: string | null = null;
  const [perFair, episodes, tagReview] = await Promise.all([
    Promise.all(
      notEnded.map(async (e) => {
        const [booths, board, mapOpen] = await Promise.all([
          orNull(repo.listBoothsByExhibitionId(e.id)),
          orNull(loadContactBoard(repo, e, today)),
          countMapOpen(repo, e, today),
        ]);
        return { e, booths, rows: board?.rows ?? null, mapOpen };
      }),
    ),
    repo.listCardNewsEpisodes().catch((err) => {
      cardNewsError = err instanceof Error ? err.message : String(err);
      return null;
    }),
    orNull(repo.countBrandsWithPendingTags()),
  ]);

  const boards = new Map<string, BoardRow[]>();
  const boothsByFair = new Map<string, BoothListItem[]>();
  for (const f of perFair) {
    if (f.rows) boards.set(f.e.id, f.rows);
    if (f.booths) boothsByFair.set(f.e.id, f.booths);
  }

  const inputs: FairScheduleInput[] = perFair.map(({ e, booths, rows, mapOpen }) => {
    const eps = episodes?.filter((x) => x.exhibitionId === e.id) ?? null;
    return {
      id: e.id,
      slug: e.slug,
      name: e.name,
      startDate: e.startDate,
      endDate: e.endDate,
      venue: e.venue || null,
      // 보냄 = 안 보냄이 아닌 줄 전부(연락 보드 "보냄" 합계와 같은 셈).
      contact: rows ? contactFacts(rows) : null,
      cardNews: eps ? { episodes: eps.length, posted: eps.filter(isPostedEpisode).length } : null,
      service: {
        floorplan: floorplanSlugs.has(e.slug),
        booths: booths ? booths.filter((b) => (b.kind ?? "exhibitor") === "exhibitor").length : null,
        // 브랜드 수 = 보드 줄 수(그 행사의 참가). 보드를 못 읽었으면 모름.
        brands: rows ? rows.length : null,
      },
      mapOpen,
    };
  });
  const fairs = buildFairCards(inputs, today);

  const todayView = await loadAdminToday(repo, { exhibitions, boothsByFair, today, floorplanSlugs, boards });
  const byKey = new Map(todayView.items.map((i) => [i.key as string, i]));
  const approvals: ApprovalRow[] = APPROVAL_KEYS.flatMap((k) => {
    const it = byKey.get(k);
    return it ? [{ key: it.key, label: it.label, hint: it.hint, href: it.href, count: it.count }] : [];
  });
  // 인입 대기 줄은 "slug: 종류"로 온다. 홈에서는 행사 이름으로 바꾸고 행사마다 한 줄로 묶는다.
  for (const a of approvals) {
    if (a.key === "intake" && a.count.state === "ok" && a.count.notes) a.count = { ...a.count, notes: intakeLines(a.count.notes, exhibitions) };
  }
  // 태그 검토는 메뉴 숫자와 같은 함수(countBrandsWithPendingTags)로 센다.
  approvals.splice(3, 0, {
    key: "tags",
    label: "태그 검토 대기",
    hint: "자동 태깅이 단 태그를 아직 안 본 브랜드 수",
    href: "/admin/tags/review",
    count: tagReview === null ? { state: "unavailable", reason: "읽지 못했어요" } : { state: "ok", count: tagReview },
  });
  const others = todayView.items.filter(
    (i) => !(APPROVAL_KEYS as readonly string[]).includes(i.key) && needsAction(i.count),
  );

  return { today, warnings: buildWarnings(fairs, today), fairs, week: weekDeadlines(fairs, today), approvals, others, cardNewsError };
}
