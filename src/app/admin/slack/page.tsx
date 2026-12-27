import Link from "next/link";
import { getRepository } from "@/lib/repositories";
import { todayISO } from "@/lib/exhibition/current";
import { getAdminFairScope } from "@/lib/admin/fair-scope";
import { readChannels, slackChannelUrl, type ChannelFeed } from "@/lib/admin/slack-feed";
import { SLACK_BOTS, SLACK_BOT_NAMES, type SlackBot } from "@/lib/slack/bots";
import { getPenguinStore } from "@/lib/penguin/store";
import { openRequestCount, type AsideFeed } from "@/lib/brands/aside-feed";
import { selectBriefing } from "@/lib/tokki/slots";
import type { OpsTask } from "@/lib/types";
import { dueLabel } from "@/lib/tokki/format";
import { addDays } from "@/lib/tokki/dates";
import { AdminFairHeader } from "@/components/admin/admin-fair-header";
import { AsidePanel } from "@/components/admin/slack/aside-panel";
import { TokkiTodo, type TodoRow } from "@/components/admin/slack/tokki-todo";
import { cn } from "@/lib/utils";
import { adminPageGate } from "@/components/admin/admin-page-gate";

/** 소통 화면 할 일 칸: 브리핑의 지남, 오늘과 이틀 안 마감(이 화면이 읽는 범위). */
const briefingRows = (open: OpsTask[], today: string) => {
  const b = selectBriefing(open, today);
  return [...b.overdue, ...b.today, ...b.week];
};

export const metadata = { title: "슬랙 모아 보기" };
export const dynamic = "force-dynamic";

/** 채널마다 한 줄 설명(봇이 무엇을 언제 올리나). */
const CHANNEL_NOTE: Record<SlackBot, string> = {
  penguin: "우편펭귄. 메일, 브랜드 연락, 답장 안 한 것",
  tokki: "달력토끼. 9시, 18시",
  beaver: "점검비버. 바뀌는 대로",
  chamsae: "소식참새. 21시 하루 한 번",
  owl: "지표부엉이. 하루 지표",
};
const ORDER: SlackBot[] = ["penguin", "tokki", "beaver", "chamsae", "owl"];
type Ch = SlackBot | "aside";

const when = (ts: string) =>
  new Date(Number(ts.split(".")[0]) * 1000).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * 관리자 > 소통(2026-12-07 PRD 인터뷰 12, 시안 A). 왼쪽 채널, 가운데 고른 채널의 글, 오른쪽 달력토끼 할 일.
 * 슬랙 글은 저장하지 않고 열 때마다 봇 토큰으로 읽기만 한다(lib/admin/slack-feed.ts). 답은 슬랙에서 쓴다.
 * Aside 요청함은 연락 보드와 같은 표(penguin_draft, penguin_inbound)라 고른 행사 기준이다.
 */
export default async function AdminSlackPage({ searchParams }: { searchParams: Promise<{ ch?: string }> }) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const raw = (await searchParams).ch;
  const ch: Ch = raw === "aside" || (SLACK_BOT_NAMES as string[]).includes(raw ?? "") ? (raw as Ch) : "aside";
  const { exhibitions, exhibition } = await getAdminFairScope();
  const repo = await getRepository();
  const today = todayISO();

  const [feeds, aside, graph, open, done] = await Promise.all([
    readChannels(),
    exhibition ? getPenguinStore().listByExhibition(exhibition.id).catch((): AsideFeed | null => null) : Promise.resolve(null),
    exhibition ? repo.loadExhibitorGraph().catch(() => null) : Promise.resolve(null),
    repo.listOpsTasks({ status: ["open"], dueOnOrBefore: addDays(today, 2) }).catch(() => null),
    repo.listOpsTasks({ status: ["done"], dueOnOrAfter: addDays(today, -30) }).catch(() => null),
  ]);
  const feedOf = new Map<SlackBot, ChannelFeed>(feeds.map((f) => [f.bot, f]));
  const fairName = new Map(exhibitions.map((e) => [e.id, e.name]));
  const names = Object.fromEntries(
    (graph?.participants ?? []).filter((p) => p.exhibitionId === exhibition?.id).map((p) => [p.id, p.displayName]),
  );

  // #일정 9시 브리핑의 지남과 오늘, 이번 주 앞 이틀(selectBriefing). 오늘 다 한 것은 되돌릴 수 있게 아래에 둔다.
  const todo: TodoRow[] | null = open
    ? [
        ...briefingRows(open, today).map((t) => ({
          id: t.id,
          title: t.title,
          fair: t.exhibitionId ? (fairName.get(t.exhibitionId) ?? null) : null,
          due: dueLabel(t.dueOn, today),
          done: false,
        })),
        ...(done ?? [])
          .filter((t) => t.doneAt && new Date(t.doneAt).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }) === today)
          .map((t) => ({ id: t.id, title: t.title, fair: t.exhibitionId ? (fairName.get(t.exhibitionId) ?? null) : null, due: "", done: true })),
      ]
    : null;

  const chLink = (c: Ch) => `/admin/slack?ch=${c}`;
  const sel = ch === "aside" ? null : feedOf.get(ch)!;

  return (
    <div data-admin-wide className="grid gap-5">
      <AdminFairHeader
        title="슬랙 모아 보기"
        exhibition={exhibition}
        description="봇 다섯 채널과 Aside 요청함, 달력토끼 할 일을 한 곳에서 봐요. 답은 슬랙에서 써요."
      />
      <div className="grid items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)_18rem]">
        <nav aria-label="채널" className="overflow-hidden rounded-2xl border border-border bg-card">
          {(["penguin", "aside", ...ORDER.slice(1)] as Ch[]).map((c) => {
            const f = c === "aside" ? null : feedOf.get(c);
            const count = c === "aside" ? (aside ? openRequestCount(aside.drafts) : null) : f?.state === "ok" ? f.posts.length : null;
            return (
              <Link
                key={c}
                href={chLink(c)}
                aria-current={c === ch ? "page" : undefined}
                className={cn("grid gap-0.5 border-b border-border px-4 py-2.5 last:border-b-0 hover:bg-secondary/60", c === ch && "bg-primary/5")}
              >
                <span className="flex items-center justify-between gap-2">
                  <b className="text-sm">{c === "aside" ? "Aside 요청함" : `#${SLACK_BOTS[c].channel}`}</b>
                  {count !== null && <span className="text-xs font-semibold tabular text-muted-foreground">{count}</span>}
                </span>
                <small className="text-[11px] text-muted-foreground">
                  {c === "aside" ? "to-aside.md, revisions.md 대신. 열린 요청 수" : CHANNEL_NOTE[c]}
                  {f && f.state !== "ok" ? ". 기록 없음" : ""}
                </small>
              </Link>
            );
          })}
        </nav>

        <section aria-label={ch === "aside" ? "Aside 요청함" : `#${SLACK_BOTS[ch].channel}`} className="grid gap-3">
          {ch === "aside" ? (
            exhibition ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-base font-bold">Aside 요청함</h2>
                  <small className="text-xs text-muted-foreground">{exhibition.name}</small>
                </div>
                <AsidePanel feed={aside} names={names} exhibitionId={exhibition.id} />
              </>
            ) : (
              <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">위에서 행사를 고르면 그 행사의 Aside 요청함이 보여요.</p>
            )
          ) : (
            <ChannelPanel feed={sel!} />
          )}
        </section>

        <aside aria-label="할 일" className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-2.5">
            <b className="text-sm">할 일(달력토끼)</b>
            <small className="text-[11px] text-muted-foreground">#일정과 같은 목록</small>
          </div>
          {todo ? <TokkiTodo rows={todo} /> : <p className="px-4 py-6 text-sm text-muted-foreground">할 일을 읽지 못했어요. 기록 없음</p>}
          <p className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
            버튼은 슬랙 버튼과 같아요. 할 일 더하기와 마감 바꾸기는 <Link href="/admin/tasks" className="font-semibold text-primary hover:underline">할 일</Link>에서 해요.
          </p>
        </aside>
      </div>
    </div>
  );
}

function ChannelPanel({ feed }: { feed: ChannelFeed }) {
  const head = (
    <div className="flex items-baseline justify-between gap-2">
      <h2 className="text-base font-bold">#{SLACK_BOTS[feed.bot].channel}</h2>
      <small className="text-xs text-muted-foreground">{SLACK_BOTS[feed.bot].label}</small>
    </div>
  );
  if (feed.state !== "ok")
    return (
      <>
        {head}
        <div className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
          <p className="font-semibold">기록 없음</p>
          <p className="mt-1 text-xs">{feed.reason}</p>
        </div>
      </>
    );
  return (
    <>
      {head}
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        {feed.posts.length === 0 && <p className="px-4 py-6 text-sm text-muted-foreground">최근 글이 없어요.</p>}
        <ul className="divide-y divide-border">
          {feed.posts.map((p) => (
            <li key={p.ts} className="grid gap-1 px-4 py-3">
              <div className="flex flex-wrap items-baseline gap-2 text-xs">
                <b>{p.author}</b>
                <small className="text-muted-foreground">{when(p.ts)}</small>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm">{p.text}</p>
              {p.replies > 0 && <small className="text-[11px] font-semibold text-primary">스레드 {p.replies}</small>}
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3">
          <span className="text-xs text-muted-foreground">답은 슬랙에서 써요</span>
          <a
            href={slackChannelUrl(feed.channelId)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-11 items-center rounded-md bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90"
          >
            슬랙에서 열기
          </a>
        </div>
      </div>
    </>
  );
}
