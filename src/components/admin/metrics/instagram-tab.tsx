import Link from "next/link";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { kstDay, kstTime, mmdd } from "@/lib/card-news/calendar";
import type { IgMediaSnapshot, IgMetric } from "@/lib/instagram/insights";
import { REACH_TREND_POSTS, type FairIgReach, type IgPostRow, type IgView } from "@/lib/admin/ig-load";
import { LineChartSvg } from "@/components/admin/line-chart-svg";

/**
 * 지표 > 인스타(2026-12-07 PRD 인터뷰 8): 팔로워 추이와 게시물별 숫자(24시간, 7일, 마지막 읽기). 고른 행사의 게시물 먼저.
 * 숫자는 0088 표에 쌓인 것만 보인다. 없으면 "기록 없음"(가까운 값으로 메우지 않는다).
 */

const COLS: Array<{ key: IgMetric; label: string }> = [
  { key: "reach", label: "도달" },
  { key: "views", label: "조회" },
  { key: "saved", label: "저장" },
  { key: "shares", label: "공유" },
  { key: "profile_visits", label: "프로필 방문" },
  { key: "follows", label: "팔로우" },
];

const none = <span className="text-muted-foreground">기록 없음</span>;
const when = (iso: string) => `${mmdd(kstDay(iso))} ${kstTime(iso)}`;

function ReadError({ error }: { error: string }) {
  return (
    <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
      인스타 기록을 읽지 못했어요. 마이그레이션 0088을 적용했는지 확인해 주세요. ({error})
    </p>
  );
}

function Followers({ rows }: { rows: IgView["followers"] }) {
  const latest = rows[rows.length - 1];
  return (
    <Card className="grid content-start gap-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-extrabold">팔로워</h2>
        <span className="text-xs text-muted-foreground">최근 30일, 하루 한 번 읽은 수</span>
      </div>
      {!latest ? (
        <p className="text-sm text-muted-foreground">기록 없음</p>
      ) : (
        <>
          <p className="text-4xl font-extrabold tabular-nums">
            {latest.followers}
            <span className="ml-1 text-sm font-semibold text-muted-foreground">명, {mmdd(latest.day)} 기준</span>
          </p>
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1.5 font-semibold">날짜</th>
                <th className="py-1.5 text-right font-semibold">팔로워</th>
                <th className="py-1.5 text-right font-semibold">전날보다</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {[...rows].reverse().map((d) => (
                <tr key={d.day}>
                  <td className="py-1.5 tabular-nums">{mmdd(d.day)}</td>
                  <td className="py-1.5 text-right tabular-nums">{d.followers}</td>
                  <td className={cn("py-1.5 text-right tabular-nums", d.change !== null && d.change < 0 && "text-destructive")}>
                    {d.change === null ? <span className="text-xs text-muted-foreground">전날 기록 없음</span> : `${d.change >= 0 ? "+" : ""}${d.change}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}

function PointRow({ label, snap, first, post }: { label: string; snap: IgMediaSnapshot | null; first: boolean; post: IgPostRow }) {
  return (
    <tr className={cn("align-top", first ? "border-t border-border" : "")}>
      {first && (
        <td rowSpan={3} className="px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {post.thisFair && <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-bold text-primary">이 행사</span>}
            <b>{post.episode ? post.episode.label : (post.captionHead ?? "캡션 기록 없음")}</b>
          </div>
          <small className="block text-muted-foreground">{post.episode ? post.episode.title : "회차 연결 기록 없음"}</small>
          <small className="block text-muted-foreground tabular-nums">올림 {when(post.postedAt)}</small>
          {post.permalink && (
            <a href={post.permalink} target="_blank" rel="noreferrer" className="text-xs font-semibold text-primary hover:underline">
              인스타에서 보기
            </a>
          )}
          {post.lastError && <small className="block text-destructive">마지막 읽기 실패: {post.lastError}</small>}
        </td>
      )}
      <td className="whitespace-nowrap px-3 py-1.5 text-muted-foreground">
        {label}
        {snap && <span className="ml-1 text-[11px]">(게시 {snap.ageHours}시간)</span>}
      </td>
      {snap
        ? COLS.map((c) => (
            <td key={c.key} className="px-3 py-1.5 text-right tabular-nums">
              {typeof snap.metrics[c.key] === "number" ? snap.metrics[c.key] : none}
            </td>
          ))
        : <td colSpan={COLS.length} className="px-3 py-1.5 text-right">{none}</td>}
    </tr>
  );
}

function Posts({ posts }: { posts: IgPostRow[] }) {
  return (
    <Card className="grid content-start gap-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-extrabold">게시물</h2>
        <span className="text-xs text-muted-foreground">최근 90일과 회차에 이은 게시물. 고른 행사의 게시물이 먼저예요</span>
      </div>
      {posts.length === 0 ? (
        <p className="text-sm text-muted-foreground">기록 없음</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-semibold">게시물</th>
                <th className="px-3 py-2 font-semibold">시점</th>
                {COLS.map((c) => (
                  <th key={c.key} className="px-3 py-2 text-right font-semibold">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {posts.map((p) => [
                <PointRow key={`${p.mediaId}-24`} label="24시간" snap={p.at24h} first post={p} />,
                <PointRow key={`${p.mediaId}-7d`} label="7일" snap={p.at7d} first={false} post={p} />,
                <PointRow key={`${p.mediaId}-last`} label="마지막 읽기" snap={p.latest} first={false} post={p} />,
              ])}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        매일 13시 30분에 읽어요. 24시간 값은 게시 뒤 24시간에서 72시간 사이, 7일 값은 168시간에서 216시간 사이의 첫 읽기예요. 그 사이에 읽은 게 없으면 기록 없음이에요.
        릴스는 프로필 방문과 팔로우를 주지 않아요. 회차와 잇기는{" "}
        <Link href="/admin/content" className="font-semibold text-primary hover:underline">
          콘텐츠
        </Link>
        에서 편을 고른 뒤 인스타 게시물 잇기로 해요.
      </p>
    </Card>
  );
}

const DAY_MS = 864e5;
/** 게시 뒤 시간 눈금: 1일, 3일, 7일, 14일, 30일(범위 안의 것만). */
const AGE_TICKS = [24, 72, 168, 336, 720];
const ageLabel = (h: number) => (h < 48 ? `${Math.round(h)}시간` : `${Math.round(h / 24)}일`);
const dayLabel = (x: number) => mmdd(new Date(Math.round(x) * DAY_MS).toISOString().slice(0, 10));

/** PRD 인터뷰 15: 팔로워 날짜별, 게시물별 도달 추이(가로축 게시 뒤 시간)를 선 그래프로. 숫자는 아래 표와 같은 기록이다. */
function Trends({ view }: { view: IgView }) {
  const followers = [{ id: "followers", label: "팔로워", points: view.followers.map((d) => ({ x: Date.parse(`${d.day}T00:00:00Z`) / DAY_MS, y: d.followers })) }];
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <Card className="grid content-start gap-3 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-extrabold">팔로워 추이</h2>
          <span className="text-xs text-muted-foreground">최근 30일, 날짜별</span>
        </div>
        <LineChartSvg series={followers} ariaLabel="날짜별 팔로워 선 그래프" formatX={dayLabel} formatY={(v) => `${v}명`} yFrom="range" empty="팔로워 기록이 아직 없어요" table />
      </Card>
      <Card className="grid content-start gap-3 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-extrabold">게시물별 도달 추이</h2>
          <span className="text-xs text-muted-foreground">가로는 게시 뒤 시간, 최근 {REACH_TREND_POSTS}개</span>
        </div>
        <LineChartSvg
          series={view.reachTrend}
          ariaLabel="게시물별 게시 뒤 시간에 따른 도달 선 그래프"
          formatX={ageLabel}
          xTicks={AGE_TICKS}
          legend
          table
          xName="게시 뒤"
          empty="도달을 읽은 게시물이 아직 없어요"
        />
      </Card>
    </div>
  );
}

export function InstagramTab({ view }: { view: IgView }) {
  return (
    <div className="grid gap-5">
      {view.error && <ReadError error={view.error} />}
      {!view.error && <Trends view={view} />}
      <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Followers rows={view.followers} />
        <Posts posts={view.posts} />
      </div>
    </div>
  );
}

/** 행사별 탭의 인스타 칸: 이 행사 회차와 이은 게시물의 도달 합. */
export function FairIgCard({ ig, fairId }: { ig: FairIgReach; fairId: string }) {
  return (
    <Card className="grid content-start gap-2 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-extrabold">이 행사 인스타 도달</h2>
        <Link href={`/admin/metrics?tab=instagram&fair=${encodeURIComponent(fairId)}`} className="text-xs font-semibold text-primary hover:underline">
          게시물별로 보기
        </Link>
      </div>
      {ig.error && <p className="text-xs text-muted-foreground">인스타 기록을 읽지 못했어요. 마이그레이션 0088을 적용했는지 확인해 주세요.</p>}
      <p className="text-3xl font-extrabold tabular-nums">
        {ig.reach ? ig.reach.sum : <span className="text-xl text-muted-foreground">기록 없음</span>}
      </p>
      <p className="rounded-lg bg-secondary px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        {ig.linked === 0
          ? "이 행사 회차와 이은 게시물이 없어요. 콘텐츠에서 편을 고른 뒤 인스타 게시물 잇기로 이어 주세요."
          : `이 행사 회차와 이은 게시물 ${ig.linked}개 가운데 숫자를 읽은 ${ig.reach?.posts ?? 0}개의 도달(마지막 읽기)을 더했어요. 같은 사람이 여러 게시물에 겹칠 수 있어요.`}
      </p>
    </Card>
  );
}
