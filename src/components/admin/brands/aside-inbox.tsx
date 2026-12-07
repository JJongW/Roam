"use client";

import { ASIDE_KIND_LABEL } from "@/lib/penguin/aside";
import { asideRequests, DRAFT_STATUS_VIEW, type AsideFeed } from "@/lib/brands/aside-feed";
import type { PenguinDraft, PenguinInbound } from "@/lib/penguin/store";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/common/states";

/**
 * Aside 요청함(연락 보드 둘째 탭)과 브랜드 칸의 원문(2026-12-07 Ted, 시안 A).
 * 우편펭귄 표(penguin_draft, penguin_inbound)를 읽기만 한다. 원문은 고치지 않고 그대로 보인다.
 * 기록이 없으면 "기록 없음". 시안의 "새 요청 쓰기"는 예시라 만들지 않았다(요청은 지금처럼 슬랙 #연락에서).
 */

const when = (iso: string) =>
  new Date(iso).toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const STATUS_TONE: Record<PenguinDraft["status"], string> = {
  draft: "bg-secondary text-muted-foreground",
  handed: "bg-warning/15 text-warning",
  sent: "bg-success/15 text-success",
  discarded: "bg-secondary text-muted-foreground",
};

function DraftItem({ d, brand, onBrand }: { d: PenguinDraft; brand?: string; onBrand?: () => void }) {
  return (
    <li className="space-y-1.5 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className={cn("rounded-full px-2 py-0.5 font-semibold", STATUS_TONE[d.status])}>{DRAFT_STATUS_VIEW[d.status]}</span>
        {brand &&
          (onBrand ? (
            <button type="button" className="cursor-pointer font-semibold text-foreground underline" onClick={onBrand}>
              {brand}
            </button>
          ) : (
            <span className="font-semibold text-foreground">{brand}</span>
          ))}
        <span>
          {ASIDE_KIND_LABEL[d.kind]} {d.recipient}
        </span>
        <span className="ml-auto">{when(d.createdAt)}</span>
      </div>
      {d.subject && <p className="text-sm font-semibold">{d.subject}</p>}
      <p className="line-clamp-6 text-sm whitespace-pre-wrap">{d.body}</p>
      {d.warnings.length > 0 && <p className="text-xs text-warning">{d.warnings.join(", ")}</p>}
    </li>
  );
}

function InboundItem({ i, brand, onBrand }: { i: PenguinInbound; brand?: string; onBrand?: () => void }) {
  return (
    <li className="space-y-1.5 rounded-xl bg-secondary/40 p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {brand &&
          (onBrand ? (
            <button type="button" className="cursor-pointer font-semibold text-foreground underline" onClick={onBrand}>
              {brand}
            </button>
          ) : (
            <span className="font-semibold text-foreground">{brand}</span>
          ))}
        <span>
          {ASIDE_KIND_LABEL[i.kind]} {i.sender}
        </span>
        <span className="ml-auto">{when(i.createdAt)}</span>
      </div>
      {i.subject && <p className="text-sm font-semibold">{i.subject}</p>}
      <p className="text-sm whitespace-pre-wrap">{i.body}</p>
    </li>
  );
}

/** 브랜드 칸 안: 이 브랜드의 받은 원문과 Aside에 넘긴 답장. */
export function AsideThread({ feed }: { feed: AsideFeed }) {
  return (
    <section className="space-y-3">
      <p className="text-xs font-bold text-muted-foreground">Aside와 주고받은 원문</p>
      {feed.inbound.length === 0 && feed.drafts.length === 0 ? (
        <p className="text-sm text-muted-foreground">기록 없음</p>
      ) : (
        <ol className="space-y-2">
          {feed.inbound.map((i) => (
            <InboundItem key={i.id} i={i} />
          ))}
          {feed.drafts.map((d) => (
            <DraftItem key={d.id} d={d} />
          ))}
        </ol>
      )}
    </section>
  );
}

/** 둘째 탭: 행사 전체의 Aside 요청(넘긴 답장)과 받은 답장 원문. 브랜드 이름을 누르면 보드에서 그 브랜드를 연다. */
export function AsideInbox({
  feed,
  nameOf,
  onBrand,
}: {
  feed: AsideFeed | null;
  nameOf: (participantId: string) => string | undefined;
  onBrand: (participantId: string) => void;
}) {
  if (!feed) return <EmptyState title="Aside 기록을 읽지 못했어요" description="잠시 뒤 다시 열어 주세요." bordered />;
  const requests = asideRequests(feed.drafts);
  const brandProps = (pid: string) => {
    const name = nameOf(pid);
    return {
      brand: name ?? "보드에 없는 브랜드",
      onBrand: name ? () => onBrand(pid) : undefined,
    };
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="space-y-3 p-4">
        <div>
          <p className="text-base font-extrabold">Aside에게 넘긴 답장</p>
          <p className="text-xs text-muted-foreground">
            우편펭귄 초안을 #연락에서 Aside에게 넘긴 것이에요. 열린 요청이 먼저, Aside가 보냄이라고 답하면 처리로 바뀌어요
          </p>
        </div>
        {requests.length === 0 ? (
          <p className="text-sm text-muted-foreground">기록 없음</p>
        ) : (
          <ol className="space-y-2">
            {requests.map((d) => (
              <DraftItem key={d.id} d={d} {...brandProps(d.participantId)} />
            ))}
          </ol>
        )}
      </Card>
      <Card className="space-y-3 p-4">
        <div>
          <p className="text-base font-extrabold">브랜드 답장 원문</p>
          <p className="text-xs text-muted-foreground">Aside가 #연락에 올린 원문 그대로예요. 이 행사 {feed.inbound.length}건</p>
        </div>
        {feed.inbound.length === 0 ? (
          <p className="text-sm text-muted-foreground">기록 없음</p>
        ) : (
          <ol className="space-y-2">
            {feed.inbound.map((i) => (
              <InboundItem key={i.id} i={i} {...brandProps(i.participantId)} />
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
