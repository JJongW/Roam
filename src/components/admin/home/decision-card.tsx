"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import type { ApprovalRow } from "@/lib/admin/home-load";

/**
 * 결정 창에 적는 "확정하면 이렇게 돼요". 지금 있는 그 화면이 실제로 하는 일만 적는다.
 * 창 안 버튼은 그 화면으로 보낸다. 홈에서 새로 쓰지 않는다(2026-12-07 헤더: 새 쓰기 경로 금지).
 */
const DECIDE: Record<string, { screen: string; /** 버튼 괄호 안. {n}이 수. */ unit: string; changes: string; stays: string }> = {
  articles: {
    screen: "아티클",
    unit: "{n}편",
    changes: "아티클 화면에서 승인한 글만 공개돼요. 반려하면 초안으로 남아요",
    stays: "승인과 반려는 되돌리기로 다시 초안으로 돌릴 수 있어요",
  },
  brandLinks: {
    screen: "연결 확인",
    unit: "짝 {n}개",
    changes: "이름만 같은 짝을 하나씩 보고, 이으면 그 참가가 같은 브랜드로 이어져요",
    stays: "연결 안 함으로 둔 짝은 다시 묻지 않아요",
  },
  drafts: {
    screen: "초안 검수",
    unit: "{n}건",
    changes: "사람이 볼 초안을 박람회마다 하나씩 보고 정해요",
    stays: "고르지 않은 초안은 그대로 남아요",
  },
  tags: {
    screen: "태그 검토",
    unit: "{n}곳",
    changes: "자동 태깅이 단 태그를 브랜드마다 보고 맞음, 아님, 바꾸기를 골라요",
    stays: "아님으로 고른 태그도 지우지 않고 검토 기록에 남아요",
  },
  verify: {
    screen: "대조 검수",
    unit: "{n}건",
    changes: "확인한 글과 다른 소개를 하나씩 대조해요",
    stays: "대조하지 않은 소개는 지금 그대로 보여요",
  },
  intake: {
    screen: "인입",
    unit: "파일 {n}개",
    changes: "올리면 바뀌는 파일이에요. 인입 화면에서 미리보기를 보고 적용해요",
    stays: "같은 행사는 덮어쓰지 않고, 양쪽 값이 다르면 충돌로 따로 빠져요",
  },
};

/** 인입 대기 목록에서 보이는 줄 수. */
const MAX_LINES = 4;

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="grid gap-1 rounded-xl bg-secondary px-4 py-3">
      <span className="truncate text-xs text-muted-foreground" title={label}>
        {label}
      </span>
      <strong className="text-2xl font-extrabold tabular">{value}</strong>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </div>
  );
}

/** 승인 대기 결정 카드. 누르면 결정 창이 열린다. 판정과 근거 고르기는 담을 데이터가 아직 없어 그리지 않는다. */
export function DecisionCard({ row }: { row: ApprovalRow }) {
  const c = row.count;
  if (c.state !== "ok") return null;
  const meta = DECIDE[row.key] ?? { screen: row.label, unit: "{n}건", changes: row.hint, stays: "" };
  const total = `${c.count}${c.atLeast ? "+" : ""}`;
  const fairs = c.byFair?.slice(0, 2) ?? [];
  // 행사별 숫자가 없는 큐(인입)는 무엇이 기다리는지 한 줄씩 보인다. 이름이 잘리지 않게 타일이 아니라 목록이다.
  const notes = !fairs.length && c.notes ? c.notes : [];
  const button = `결정하기 (${meta.unit.replace("{n}", total)})`;

  return (
    <AlertDialog>
      <Card className="grid gap-4 p-5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-muted-foreground">{meta.screen}</span>
          <span className="rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">결정 대기</span>
        </div>
        <div>
          <h3 className="text-lg font-extrabold">{row.label}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{row.hint}</p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <Tile label="기다리는 수" value={total} sub={c.atLeast ? "읽은 범위의 상한이에요" : undefined} />
          {fairs.map((f) => (
            <Tile key={f.exhibitionId} label={f.name} value={`${f.count}`} />
          ))}
        </div>
        {notes.length > 0 && (
          <ul className="grid gap-1 text-sm">
            {notes.slice(0, MAX_LINES).map((n) => (
              <li key={n} className="text-muted-foreground">
                {n}
              </li>
            ))}
            {notes.length > MAX_LINES && <li className="text-xs text-muted-foreground">{notes.length - MAX_LINES}곳 더 있어요</li>}
          </ul>
        )}
        <AlertDialogTrigger asChild>
          <Button className="w-full">
            {button}
            <ArrowRight aria-hidden />
          </Button>
        </AlertDialogTrigger>
      </Card>

      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <span className="text-xs font-semibold text-muted-foreground">{meta.screen} / 결정</span>
          <AlertDialogTitle>{row.label}</AlertDialogTitle>
          <AlertDialogDescription>{row.hint}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="mt-4 grid gap-1 rounded-xl border border-border p-4 text-sm">
          <b className="pb-2">확정하면 이렇게 돼요</b>
          <Row k="바뀌는 것" v={meta.changes} />
          {meta.stays && <Row k="남는 것" v={meta.stays} />}
          <Row k="기다리는 수" v={`${total}${c.byFair?.length ? `, 박람회 ${c.byFair.length}곳` : ""}`} />
          <Row k="다음 화면" v={`${meta.screen} 화면에서 하나씩 정해요`} />
        </div>
        <AlertDialogFooter className="grid grid-cols-[1fr_1.4fr] gap-2.5">
          <AlertDialogCancel>나중에 보기</AlertDialogCancel>
          <AlertDialogAction asChild>
            <Link href={row.href}>
              {meta.screen}에서 결정하기
              <ArrowRight aria-hidden />
            </Link>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] gap-3 border-t border-border py-2">
      <span className="text-muted-foreground">{k}</span>
      <span>{v}</span>
    </div>
  );
}
