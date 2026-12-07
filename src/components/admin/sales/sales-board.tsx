// 수익과 B2B의 영업 보드와 영업 건 상세(2026-12-08 PRD 인터뷰 13, 영업 시안 A). 서버 컴포넌트.
// 시안의 예시 카드와 이름은 쓰지 않는다. 기록이 없으면 "기록 없음". 왼쪽 세로 강조 막대는 쓰지 않는다.
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { SALES_STAGES } from "@/lib/admin/revenue";
import {
  dealSubline,
  dueOn,
  KIND_LABEL,
  krw,
  PAYMENT_KIND_LABEL,
  PRODUCT_LABEL,
  stageIndex,
  stageLabel,
  STATUS_LABEL,
  TIER_LABEL,
  DISCLOSURE_FROM,
} from "@/lib/admin/sales";
import { maskEmail } from "@/lib/admin/settings";
import { canUndo } from "@/lib/admin/undo";
import { cn } from "@/lib/utils";
import type { ChangeRecord, SalesDeal, SalesDealPayment } from "@/lib/types";
import { DealMoveButtons, DisclosureButton, PaymentForm, UndoButton } from "./sales-actions";

const md = (s: string | null) => (s ? `${s.slice(5, 7)}-${s.slice(8, 10)}` : "");
const kstDay = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10) : null);
const who = (a: string | null | undefined) => (a ? (a.includes("@") ? maskEmail(a) : a) : "누군지 기록 없음");

function neighbors(d: SalesDeal) {
  const i = stageIndex(d.stage);
  const at = (j: number) => (SALES_STAGES[j] ? { key: SALES_STAGES[j].key, label: SALES_STAGES[j].label } : null);
  return { prev: at(i - 1), next: at(i + 1) };
}

export function SalesBoard({ deals, fairName, selected }: { deals: SalesDeal[] | null; fairName: (id: string | null) => string | null; selected: string | null }) {
  const live = (deals ?? []).filter((d) => d.status === "open" || d.status === "paused");
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-7">
      {SALES_STAGES.map((s) => {
        const here = live.filter((d) => d.stage === s.key);
        return (
          <div key={s.key} className="grid content-start gap-1.5 rounded-xl bg-secondary/60 p-2" aria-label={`${s.no} ${s.label}`}>
            <span className="flex justify-between gap-1 text-xs font-bold text-muted-foreground">
              <span>
                {s.no} {s.label}
              </span>
              {here.length > 0 && <span>{here.length}</span>}
            </span>
            {here.length === 0 ? (
              <span className="rounded-lg border border-dashed border-border px-2 py-3 text-center text-[11px] text-muted-foreground">기록 없음</span>
            ) : (
              here.map((d) => {
                const { prev, next } = neighbors(d);
                const due = dueOn(d);
                return (
                  <Card key={d.id} className={cn("grid gap-1 p-2 text-[11px]", selected === d.id && "border-primary")}>
                    <Link href={`/admin/revenue?deal=${d.id}`} className="text-xs font-bold hover:underline">
                      {d.counterpart}
                    </Link>
                    <span className="text-muted-foreground">{dealSubline(d)}</span>
                    {fairName(d.exhibitionId) && <span className="text-muted-foreground">{fairName(d.exhibitionId)}</span>}
                    {due && <span>다음 할 날 {md(due)}</span>}
                    {d.status === "paused" && <span className="w-fit rounded-full bg-secondary px-2 py-0.5 font-bold text-muted-foreground">멈춤</span>}
                    <DealMoveButtons id={d.id} status={d.status} prev={prev} next={next} />
                  </Card>
                );
              })
            )}
            <small className="text-[10px] leading-snug text-muted-foreground">{s.no === 6 ? "표시 문구 확인이 있어야 넘어가요" : (s.due ?? s.output)}</small>
          </div>
        );
      })}
    </div>
  );
}

/** 끝난 건과 놓친 건(보드 밖). */
export function ClosedDeals({ deals }: { deals: SalesDeal[] }) {
  const done = deals.filter((d) => d.status === "won" || d.status === "lost");
  if (done.length === 0) return null;
  return (
    <div className="grid gap-1.5">
      <b className="text-sm">끝남과 놓침 {done.length}</b>
      <div className="flex flex-wrap gap-1.5">
        {done.map((d) => (
          <Link key={d.id} href={`/admin/revenue?deal=${d.id}`} className="rounded-full border border-border px-3 py-1 text-xs hover:bg-secondary">
            {d.counterpart} {STATUS_LABEL[d.status]}
            {d.lostReason ? `: ${d.lostReason.slice(0, 30)}` : ""}
          </Link>
        ))}
      </div>
    </div>
  );
}

export function DealDetail({
  deal,
  payments,
  changes,
  fairName,
}: {
  deal: SalesDeal;
  payments: SalesDealPayment[];
  changes: ChangeRecord[] | null;
  fairName: string | null;
}) {
  const { prev, next } = neighbors(deal);
  const due = dueOn(deal);
  const locked = stageIndex(deal.stage) >= stageIndex(DISCLOSURE_FROM);
  const total = payments.reduce((s, p) => s + p.amountKrw, 0);
  const rows: [string, string][] = [
    ["상대", `${KIND_LABEL[deal.kind]}${deal.exhibitorId ? "(브랜드 파트너에서 고름)" : ""}`],
    ["상품", PRODUCT_LABEL[deal.product]],
    ["값 단계", TIER_LABEL[deal.tier]],
    ["행사", fairName ?? "고르지 않음"],
    ["단계", `${stageLabel(deal.stage)}, ${md(kstDay(deal.stageEnteredAt))}부터`],
    ["상태", STATUS_LABEL[deal.status]],
    ["다음 할 날", due ?? "기한 없음"],
    ["견적", deal.quotedKrw == null ? "기록 없음" : krw(deal.quotedKrw)],
    ["만든 사람", who(deal.createdBy)],
  ];
  if (deal.lostReason) rows.push(["놓친 이유", deal.lostReason]);
  return (
    <Card className="grid content-start gap-3 p-5" aria-label="영업 건 상세">
      <div>
        <span className="text-xs text-muted-foreground">영업 건</span>
        <h3 className="text-lg font-bold">{deal.counterpart}</h3>
        {deal.exhibitorId && (
          <Link href={`/admin/partners?brand=${encodeURIComponent(deal.exhibitorId)}`} className="text-xs text-primary hover:underline">
            브랜드 파트너에서 보기
          </Link>
        )}
      </div>
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {deal.note && <p className="whitespace-pre-wrap rounded-lg bg-secondary px-3 py-2 text-xs">{deal.note}</p>}
      <DealMoveButtons id={deal.id} status={deal.status} prev={prev} next={next} />

      <div className="grid gap-1.5 border-t border-border pt-3">
        <b className="text-xs">표시 문구 확인</b>
        <span className="text-xs text-muted-foreground">
          {deal.disclosureCheckedAt ? `${kstDay(deal.disclosureCheckedAt)}에 확인했어요` : "확인 기록 없음. 비어 있으면 6 제작 게재로 못 넘어가요(§5-4, §7-3)"}
        </span>
        <div>
          <DisclosureButton id={deal.id} checked={!!deal.disclosureCheckedAt} locked={locked} />
        </div>
      </div>

      <div className="grid gap-2 border-t border-border pt-3">
        <b className="text-xs">받은 돈 {payments.length ? `${payments.length}줄, 합계 ${krw(total)}` : ""}</b>
        {payments.length === 0 ? (
          <span className="text-xs text-muted-foreground">기록 없음</span>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-muted-foreground">
              <tr>
                <th className="py-1">종류</th>
                <th className="py-1">받은 돈</th>
                <th className="py-1">받은 날</th>
                <th className="py-1">원천징수영수증</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <td className="py-1.5">{PAYMENT_KIND_LABEL[p.kind]}</td>
                  <td className="py-1.5">{krw(p.amountKrw)}</td>
                  <td className="py-1.5">{p.receivedOn}</td>
                  <td className="py-1.5">{p.withholdingReceiptOn ?? "아직 없음"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <PaymentForm dealId={deal.id} />
      </div>

      <div className="grid gap-1.5 border-t border-border pt-3">
        <b className="text-xs">변경 이력</b>
        {changes === null ? (
          <span className="text-xs text-muted-foreground">변경 이력을 읽지 못했어요</span>
        ) : changes.length === 0 ? (
          <span className="text-xs text-muted-foreground">기록 없음</span>
        ) : (
          changes.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg bg-secondary px-3 py-2 text-[11px]">
              <span>
                <span className="text-muted-foreground">{c.createdAt.slice(5, 16).replace("T", " ")}</span> {who(c.actor)}: {c.reason}
              </span>
              {canUndo(c) && <UndoButton changeId={c.id} />}
            </div>
          ))
        )}
        <span className="text-[11px] text-muted-foreground">옮길 때마다 한 줄씩 남아요. 되돌리기도 한 줄로 남아요. 그 뒤에 또 바뀐 칸은 맨 위 줄부터 되돌려요.</span>
      </div>
    </Card>
  );
}
