"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { clsx } from "clsx";
import { ArrowLeft, ArrowRight, ArrowUp, ChevronLeft, Heart } from "lucide-react";
import { ChoiceChip } from "@/components/v2/choice-chip";
import { Snackbar, type SnackbarState } from "@/components/v2/snackbar";
import { entryCopy } from "@/lib/copy/map-entry";
import { label } from "@/lib/copy/v1";
import { isHearted, pushNote, useVisitStore, type BoothRecord, type VerdictValue } from "@/lib/stores/visit";
import { PICK_MEMO_MAX, updateRateState, withPickMemo, withVerdict } from "@/lib/rating/ui29";
import { SCREEN, track } from "@/lib/analytics/app-track";
import { useAuthStore } from "@/lib/stores/auth";
import { getShownRecords, removeShownHeartViaBrand, useShownRecords } from "@/lib/stores/booth-brands";

/** 묻는 화면 한 줄, 한 장에 쓰는 부스. 사진은 브랜드 허락 사진이 앞에 붙은 booth.images 첫 장. */
export interface RateItem {
  id: string;
  name: string;
  /** "A홀 A07" */
  place?: string;
  image?: string;
}

/** 전체 화면(묻는 화면) 틀: 지도 위를 덮고, 본문은 폰 폭 기둥 안. */
function Screen({ label: aria, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={aria}
      className="fixed inset-0 z-50 flex flex-col bg-v2-bg-layer-default pb-safe pt-safe font-v2-ui"
    >
      <div className="mx-auto flex min-h-0 w-full max-w-[var(--roam-v2-size-content-max-width)] flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}

function TextButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-v2-x9 shrink-0 items-center justify-center rounded-v2-r2 px-v2-x3-5 py-v2-x2 text-v2-t4 font-v2-bold text-v2-fg-neutral-muted active:bg-v2-bg-transparent-pressed"
    >
      {children}
    </button>
  );
}

function Photo({ src, className }: { src?: string; className: string }) {
  return (
    <div className={clsx("shrink-0 overflow-hidden bg-v2-bg-neutral-weak", className)}>
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- 브랜드 사진은 외부 주소가 제각각이라 next/image 도메인 목록에 다 넣을 수 없다
        <img src={src} alt="" className="size-full object-cover" />
      )}
    </div>
  );
}

/**
 * UI 29-05 E5-2 "이번 박람회에서 하나만 꼽는다면요?"(Figma 3958:41572).
 * 줄을 누르면 하나만 켜진다. 메모는 고른 뒤에만 쓸 수 있고 비워도 된다. 단추는 고른 곳 이름을 받고, 안 골랐으면 흐리다.
 * 꼽으면 그 부스 verdict=좋았어요(새 칸 없음, 12-13 Ted Q2). 메모는 그 부스 memo에 붙는다. 안 꼽은 곳은 아무것도 남지 않는다.
 */
export function PickOneScreen({
  slug,
  items,
  onBack,
  onLater,
  onPicked,
}: {
  slug: string;
  items: RateItem[];
  /** 뒤로: 지도의 E5-1 카드로 돌아간다. */
  onBack: () => void;
  onLater: () => void;
  onPicked: (item: RateItem, withMemo: boolean) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [memo, setMemo] = useState("");
  const chosen = items.find((i) => i.id === picked);
  useEffect(() => {
    track("screen_view", { screen: SCREEN.pickOneScreen, exhibitionSlug: slug, props: { count: items.length } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const save = () => {
    if (!chosen) return;
    const store = useVisitStore.getState();
    const before = store.records[chosen.id];
    // setVerdict는 같은 값을 다시 넣으면 풀리므로(토글) 값을 정해 넣는다.
    store.restore(chosen.id, withPickMemo(withVerdict(before, "good"), memo));
    void pushNote(chosen.id, { verdict: true, visited: true });
    updateRateState(slug, (s) => ({ ...s, pickedId: chosen.id }));
    const withMemo = memo.trim().length > 0;
    track("rate_pick_one", {
      screen: SCREEN.pickOneScreen,
      exhibitionSlug: slug,
      boothId: chosen.id,
      props: { surface: "recap", mode: "pick_one", has_memo: withMemo, count: items.length, had_verdict: before?.verdict ?? "none" },
    });
    onPicked(chosen, withMemo);
  };

  return (
    <Screen label={entryCopy.pickOneAsk}>
      <div className="flex items-center justify-between pl-v2-x1-5 pr-v2-x4 pt-v2-x0-5">
        <button
          type="button"
          aria-label={label.back}
          onClick={onBack}
          className="flex size-v2-x11 items-center justify-center rounded-v2-full text-v2-fg-neutral active:bg-v2-bg-transparent-pressed"
        >
          <ChevronLeft aria-hidden strokeWidth={2} className="size-[var(--roam-v2-icon-size-lg)]" />
        </button>
        <TextButton onClick={onLater}>{label.later}</TextButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-v2-x5 pb-v2-x4">
        <div className="mt-v2-x4 flex flex-col gap-v2-x2">
          <h2 className="text-v2-t7 font-v2-bold tracking-v2-card-title text-v2-fg-neutral">{entryCopy.pickOneAsk}</h2>
          <p className="text-v2-t4 font-v2-medium text-v2-fg-neutral-muted">{entryCopy.pickOneSub}</p>
        </div>
        <ul role="radiogroup" aria-label={entryCopy.pickOneAsk} className="mt-v2-x7 flex flex-col gap-v2-x2">
          {items.map((it) => {
            const on = it.id === picked;
            return (
              <li key={it.id}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setPicked(it.id)}
                  style={{ borderWidth: on ? "var(--roam-v2-stroke-width-s2)" : "var(--roam-v2-stroke-width-s1)" }}
                  className={clsx(
                    "flex h-v2-x22 w-full items-center gap-v2-x3-5 rounded-v2-r4 px-v2-x3-5 py-v2-x3 text-left",
                    on
                      ? "border-v2-stroke-brand-solid bg-v2-bg-brand-weak"
                      : "border-v2-stroke-neutral-weak bg-v2-bg-layer-default active:bg-v2-bg-layer-default-pressed",
                  )}
                >
                  <Photo src={it.image} className="h-v2-x16 w-v2-x12 rounded-v2-r2" />
                  <span className="flex min-w-0 flex-1 flex-col gap-v2-x0-5">
                    <span className="truncate text-v2-t5 font-v2-medium text-v2-fg-neutral">{it.name}</span>
                    {it.place && (
                      <span className="truncate text-v2-t2 font-v2-regular text-v2-fg-neutral-muted">{it.place}</span>
                    )}
                  </span>
                  <span
                    aria-hidden
                    style={on ? undefined : { borderWidth: "var(--roam-v2-stroke-width-s1-4)" }}
                    className={clsx(
                      "flex size-v2-x6 shrink-0 items-center justify-center rounded-v2-full",
                      on ? "bg-v2-bg-brand-solid" : "border-v2-stroke-neutral-weak",
                    )}
                  >
                    {on && <span className="size-v2-x2 rounded-v2-full bg-v2-fg-on-brand-solid" />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <label className="mt-v2-x7 flex flex-col gap-v2-x2">
          <span className="text-v2-t4 font-v2-bold text-v2-fg-neutral">{entryCopy.pickOneMemoLabel}</span>
          <span className="flex min-h-v2-x12 items-center gap-v2-x2 rounded-v2-r3 bg-v2-bg-neutral-weak px-v2-x4 py-v2-x3">
            <input
              type="text"
              enterKeyHint="done"
              disabled={!chosen}
              value={memo}
              maxLength={PICK_MEMO_MAX}
              placeholder={entryCopy.pickOneMemoPlaceholder}
              onChange={(e) => setMemo(e.target.value.slice(0, PICK_MEMO_MAX))}
              className="min-w-0 flex-1 bg-v2-bg-transparent text-v2-t5 font-v2-medium text-v2-fg-neutral caret-v2-fg-brand outline-none placeholder:text-v2-fg-neutral-muted disabled:opacity-100"
            />
            <span className="shrink-0 text-v2-t3 font-v2-medium tabular-nums text-v2-fg-neutral-muted">
              {memo.length} / {PICK_MEMO_MAX}
            </span>
          </span>
        </label>
      </div>
      <div className="px-v2-x5 pb-v2-x4 pt-v2-x2">
        <button
          type="button"
          disabled={!chosen}
          onClick={save}
          className={clsx(
            "flex min-h-v2-x10 w-full items-center justify-center rounded-v2-r2 px-v2-x4 py-v2-x2-5 text-v2-t4 font-v2-bold",
            chosen
              ? "bg-v2-bg-brand-solid text-v2-fg-on-brand-solid active:bg-v2-bg-brand-solid-pressed"
              : "bg-v2-bg-neutral-weak text-v2-fg-neutral-muted",
          )}
        >
          {chosen ? entryCopy.pickOneDo(chosen.name) : entryCopy.pickOneDoEmpty}
        </button>
      </div>
    </Screen>
  );
}

type Answer = VerdictValue | "skip" | "forgot";
type Input = "swipe" | "button";

/** 손을 떼었을 때 이만큼 넘었으면 답으로 받는다(px). */
const SWIPE_AT = 96;

/** 끄는 중 방향. 위로가 옆보다 크면 건너뛰기. */
function dragAnswer(dx: number, dy: number): Answer | null {
  if (-dy > SWIPE_AT && -dy > Math.abs(dx)) return "skip";
  if (dx > SWIPE_AT) return "good";
  if (dx < -SWIPE_AT) return "bad";
  return null;
}

/**
 * UI 29-03 E3-2 넘기며 고르기(Figma 3956:40834).
 * 오른쪽 좋았어요, 왼쪽 아니었어요, 위로 남기지 않고 건너뛰기. 그저 그랬어요는 단추로만.
 * 손짓은 터치(손가락, 펜)에서만 받는다. 마우스는 아래 칩과 "기억이 안 나요"로 같은 결과를 낸다(헤더 지시).
 * 카드는 고른 뒤에만 넘어가고 저절로 넘어가지 않는다. 넘긴 뒤에는 스낵바 되돌리기(Figma에 없음, 기존 방식).
 */
export function SwipeDeckScreen({
  slug,
  items,
  onLater,
  onDone,
}: {
  slug: string;
  items: RateItem[];
  /** 나중에 할게요. 넘긴 곳까지만 남는다. */
  onLater: (index: number) => void;
  /** 마지막 카드를 넘겼다. 마지막 되돌리기 스낵바는 지도 위로 넘긴다. */
  onDone: (count: number, lastUndo: Omit<SnackbarState, "key">) => void;
}) {
  const [index, setIndex] = useState(0);
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const [snack, setSnack] = useState<SnackbarState | null>(null);
  const closeSnack = useCallback(() => setSnack(null), []);
  const item = items[index];
  const next = items[index + 1];
  const ctx = { screen: SCREEN.swipeScreen, exhibitionSlug: slug };

  useEffect(() => {
    track("screen_view", { ...ctx, props: { count: items.length } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const answer = (a: Answer, input: Input) => {
    if (!item) return;
    const at = index;
    const store = useVisitStore.getState();
    const before: BoothRecord | undefined = store.records[item.id];
    const base = { ...ctx, boothId: item.id };
    const props = { surface: "ended_map", mode: "swipe", input, index: at, count: items.length };
    if (a === "skip" || a === "forgot") {
      updateRateState(slug, (s) => ({ ...s, passed: [...new Set([...s.passed, item.id])] }));
      if (a === "skip") track("rate_prompt_skip", { ...base, props });
      else track("rate_prompt_forgot", { ...base, props });
    } else {
      store.restore(item.id, withVerdict(before, a));
      void pushNote(item.id, { verdict: true, visited: true });
      track("verdict_pick", { ...base, props: { value: a } });
      track("rate_prompt_answered", { ...base, props: { ...props, value: a } });
    }
    const undo = () => {
      if (a === "skip" || a === "forgot")
        updateRateState(slug, (s) => ({ ...s, passed: s.passed.filter((x) => x !== item.id) }));
      else {
        useVisitStore.getState().restore(item.id, before);
        void pushNote(item.id, { verdict: true, visited: true });
      }
      track("rate_undo", { ...base, props: { ...props, value: a } });
    };
    const message =
      a === "skip" || a === "forgot"
        ? entryCopy.swipePassed(item.name)
        : entryCopy.swipeLeft(item.name, label.verdict[a]);
    if (at + 1 >= items.length) {
      onDone(items.length, { message, actionLabel: label.undo, onAction: undo });
      return;
    }
    setIndex(at + 1);
    setSnack({
      key: Date.now(),
      message,
      actionLabel: label.undo,
      onAction: () => {
        undo();
        setIndex(at);
      },
    });
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ dx: 0, dy: 0 });
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    setDrag({ dx: e.clientX - s.x, dy: e.clientY - s.y });
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    start.current = null;
    const a = drag ? dragAnswer(drag.dx, drag.dy) : null;
    setDrag(null);
    if (a) answer(a, "swipe");
  };

  const showing = drag ? dragAnswer(drag.dx, drag.dy) : null;
  const tilt = drag ? Math.max(-12, Math.min(12, drag.dx / 20)) : 0;

  return (
    <Screen label={entryCopy.swipeAsk}>
      <div className="flex items-center justify-between pl-v2-x5 pr-v2-x4 pt-v2-x0-5">
        <span className="text-v2-t4 font-v2-bold tabular-nums text-v2-fg-neutral-muted" aria-live="polite">
          {entryCopy.progress(Math.min(index + 1, items.length), items.length)}
        </span>
        <TextButton onClick={() => onLater(index)}>{label.later}</TextButton>
      </div>
      <p className="mt-v2-x4 flex items-center justify-center gap-v2-x1 text-v2-t2 font-v2-regular text-v2-fg-neutral-subtle">
        <ArrowUp aria-hidden className="size-[var(--roam-v2-icon-size-sm)]" />
        {entryCopy.swipeUpHint}
      </p>
      <div className="relative mx-auto mt-v2-x4 flex w-3/4 flex-col">
        {next && (
          <div
            aria-hidden
            className="absolute inset-0 flex scale-95 flex-col overflow-hidden rounded-v2-r5 border border-v2-stroke-neutral-weak bg-v2-bg-layer-floating shadow-v2-s1"
          >
            <Photo src={next.image} className="w-full flex-1" />
          </div>
        )}
        {item && (
          <div
            key={item.id}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={() => {
              start.current = null;
              setDrag(null);
            }}
            style={{
              transform: drag ? `translate(${drag.dx}px, ${Math.min(0, drag.dy)}px) rotate(${tilt}deg)` : undefined,
              transition: drag ? "none" : "transform 160ms ease-out",
            }}
            className="relative flex aspect-5/7 touch-none select-none flex-col overflow-hidden rounded-v2-r5 border border-v2-stroke-neutral-weak bg-v2-bg-layer-floating shadow-v2-s1"
          >
            <Photo src={item.image} className="w-full flex-1" />
            <div className="flex flex-col gap-v2-x1 px-v2-x4-5 pb-v2-x5 pt-v2-x3">
              <p className="truncate text-v2-t5 font-v2-medium text-v2-fg-neutral">{item.name}</p>
              {item.place && <p className="truncate text-v2-t2 font-v2-regular text-v2-fg-neutral-muted">{item.place}</p>}
            </div>
            {(showing === "good" || showing === "bad") && (
              <span className="absolute left-v2-x4 top-v2-x4 rounded-v2-full bg-v2-bg-brand-solid px-v2-x3-5 py-v2-x1-5 text-v2-t4 font-v2-bold text-v2-fg-on-brand-solid">
                {label.verdict[showing]}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="mt-v2-x2 flex items-center justify-between px-v2-x5 text-v2-t2 font-v2-regular text-v2-fg-neutral-subtle" aria-hidden>
        <span className="flex items-center gap-v2-x1">
          <ArrowLeft className="size-[var(--roam-v2-icon-size-sm)]" />
          {label.verdict.bad}
        </span>
        <span className="flex items-center gap-v2-x1">
          {label.verdict.good}
          <ArrowRight className="size-[var(--roam-v2-icon-size-sm)]" />
        </span>
      </div>
      <div className="mt-v2-x8 flex flex-col items-center gap-v2-x3">
        <div className="flex gap-v2-x2">
          {(["bad", "ok", "good"] as const).map((v) => (
            <ChoiceChip key={v} on={false} onClick={() => answer(v, "button")}>
              {label.verdict[v]}
            </ChoiceChip>
          ))}
        </div>
        <TextButton onClick={() => answer("forgot", "button")}>{entryCopy.forgot}</TextButton>
      </div>
      <div className="mt-auto px-v2-x4 pb-v2-x2">
        <Snackbar state={snack} onClose={closeSnack} className="w-full" />
      </div>
    </Screen>
  );
}

/**
 * UI 29-06 E6-2n "하트를 남길 브랜드를 골라 주세요"(Figma 3969:42122, 알림 없는 판).
 * 웹은 알림이 없어 로그인 여부와 상관없이 이 판이다. 하트는 가기 전 하트와 같은 heart(12-13 Ted Q3)라
 * 부스 카드와 같은 길(setHeart + 노트 PUT, 서버가 대표 브랜드의 브랜드 하트도 맞춘다, UI 23)로 남는다.
 * 처음에는 이미 하트가 있는 곳만 켜져 있다. 누르는 즉시 남고 다시 누르면 빠진다.
 */
export function HeartPickScreen({
  slug,
  items,
  onLater,
  onDone,
}: {
  slug: string;
  items: RateItem[];
  /** 뒤로와 나중에 할게요(iOS notifyLater와 같다). 이미 누른 하트는 그대로다. */
  onLater: () => void;
  /** 다 했어요. 지금 하트가 켜진 곳 수. */
  onDone: (hearted: number) => void;
}) {
  // 하트 칠은 부스 하트 또는 하트 남긴 브랜드(2026-12-16, lib/stores/booth-brands.ts).
  const records = useShownRecords();
  const signedIn = useAuthStore((s) => !!s.user);
  // 브랜드 하트까지 뺀 곳의 되돌리기. 같은 하트를 다시 누르면 뺀 브랜드 하트와 그 부스 하트를 그대로 살린다.
  const brandUndo = useRef(new Map<string, () => Promise<boolean>>());
  // 들어올 때 이미 하트가 있던 곳(Figma "이미 하트를 남긴 곳"). 화면 안에서 바뀌어도 그대로 둔다.
  const [already] = useState(() => new Set(items.filter((i) => isHearted(getShownRecords()[i.id])).map((i) => i.id)));
  const ctx = { screen: SCREEN.heartScreen, exhibitionSlug: slug };
  useEffect(() => {
    track("screen_view", { ...ctx, props: { count: items.length } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const toggle = (it: RateItem) => {
    const on = !isHearted(getShownRecords()[it.id]);
    const undo = brandUndo.current.get(it.id);
    brandUndo.current.delete(it.id);
    if (on && undo) {
      void undo();
      track("heart_add", { ...ctx, boothId: it.id, props: { surface: "notify", via_brand: true } });
      return;
    }
    if (!on) {
      // 브랜드 하트로 칠한 하트를 빼면 브랜드 하트를 뺀다(11-24 규칙).
      const viaBrand = removeShownHeartViaBrand(it.id, signedIn);
      if (viaBrand === "failed") return;
      if (viaBrand) {
        brandUndo.current.set(it.id, viaBrand.undo);
        track("heart_remove", { ...ctx, boothId: it.id, props: { surface: "notify", via_brand: true } });
        return;
      }
    }
    useVisitStore.getState().setHeart(it.id, on);
    void pushNote(it.id, { heart: true });
    track(on ? "heart_add" : "heart_remove", { ...ctx, boothId: it.id, props: { surface: "notify" } });
  };
  const heartedNow = items.filter((i) => isHearted(records[i.id])).length;

  return (
    <Screen label={entryCopy.heartPickTitle}>
      <div className="flex items-center justify-between pl-v2-x1-5 pr-v2-x4 pt-v2-x0-5">
        <button
          type="button"
          aria-label={label.back}
          onClick={onLater}
          className="flex size-v2-x11 items-center justify-center rounded-v2-full text-v2-fg-neutral active:bg-v2-bg-transparent-pressed"
        >
          <ChevronLeft aria-hidden strokeWidth={2} className="size-[var(--roam-v2-icon-size-lg)]" />
        </button>
        <TextButton onClick={onLater}>{label.later}</TextButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-v2-x5 pb-v2-x4">
        <div className="mt-v2-x4 flex flex-col gap-v2-x2">
          <h2 className="text-v2-t7 font-v2-bold tracking-v2-card-title text-v2-fg-neutral">{entryCopy.heartPickTitle}</h2>
          <p className="text-v2-t4 font-v2-medium text-v2-fg-neutral-muted">{entryCopy.heartPickSub}</p>
        </div>
        <ul className="mt-v2-x7 flex flex-col">
          {items.map((it) => {
            const on = isHearted(records[it.id]);
            const sub = [it.place, already.has(it.id) ? entryCopy.heartAlready : undefined].filter(Boolean).join(", ");
            return (
              <li
                key={it.id}
                className="flex h-v2-x22 items-center gap-v2-x3-5 border-b border-v2-stroke-neutral-weak py-v2-x3-5"
              >
                <Photo src={it.image} className="h-v2-x16 w-v2-x12 rounded-v2-r2" />
                <span className="flex min-w-0 flex-1 flex-col gap-v2-x0-5">
                  <span className="truncate text-v2-t5 font-v2-medium text-v2-fg-neutral">{it.name}</span>
                  {sub && <span className="truncate text-v2-t2 font-v2-regular text-v2-fg-neutral-muted">{sub}</span>}
                </span>
                {/* Roam/찜 하트 B list(32, 아이콘 16). 누르는 영역은 44로 둔다. */}
                <button
                  type="button"
                  aria-label={`${it.name} ${on ? label.heartRemove : label.heartAdd}`}
                  aria-pressed={on}
                  onClick={() => toggle(it)}
                  className={clsx(
                    "-mr-v2-x1-5 flex size-v2-x11 shrink-0 items-center justify-center rounded-v2-full bg-v2-bg-transparent active:bg-v2-bg-transparent-pressed",
                    on ? "text-v2-fg-brand" : "text-v2-fg-neutral",
                  )}
                >
                  <Heart aria-hidden className="size-[var(--roam-v2-icon-size-sm)]" fill={on ? "currentColor" : "none"} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="px-v2-x5 pb-v2-x4 pt-v2-x2">
        <button
          type="button"
          onClick={() => onDone(heartedNow)}
          className="flex min-h-v2-x10 w-full items-center justify-center rounded-v2-r2 bg-v2-bg-brand-solid px-v2-x4 py-v2-x2-5 text-v2-t4 font-v2-bold text-v2-fg-on-brand-solid active:bg-v2-bg-brand-solid-pressed"
        >
          {entryCopy.heartPickDone}
        </button>
      </div>
    </Screen>
  );
}
