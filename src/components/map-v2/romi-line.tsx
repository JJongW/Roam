"use client";

import { useState } from "react";
import { clsx } from "clsx";
import { RomiAvatar } from "@/components/v2/romi-avatar";
import { RomiCard } from "@/components/map-v2/romi-card";
import { label, MEMO_MAX } from "@/lib/copy/v1";
import { todayISO } from "@/lib/exhibition/current";
import { romiPick, romiShown } from "@/lib/romi/memory";
import { renderRomiLine, ROMI_LINES } from "@/lib/romi/romi-lines.generated";

/**
 * UI/로미 알약(Figma 2991:634, UI 28-03a). 지도 맨 아래 한 줄, 누르면 로미 시트(UI 7)가 올라온다.
 * 글은 늘 "로미에게 물어보기"(28-03 Q3 B). 열리기 전 박람회만 UI 10 문장을 그대로 쓴다.
 * `hint`가 있으면 위에 말풍선을 한 번 띄운다(28-02 H-A). 어디를 눌러도 부르는 쪽이 지운다.
 */
export function RomiPill({
  text,
  onOpen,
  hint,
  trailing,
}: {
  text: string;
  onOpen: () => void;
  hint?: string | null;
  trailing?: React.ReactNode;
}) {
  return (
    <div className="flex w-full flex-col items-start gap-v2-x2">
      {hint && (
        // 28-02 H-A 말풍선(Figma 3985:49733). 짙은 판 + 아래 꼬리, 알약 얼굴 위를 가리킨다.
        <div role="note" className="relative max-w-full">
          <p className="rounded-v2-r4 bg-v2-bg-neutral-solid px-v2-x4 py-v2-x3 text-v2-t4 font-v2-medium text-v2-fg-on-neutral-solid">
            {hint}
          </p>
          <svg
            aria-hidden
            width="16"
            height="8"
            viewBox="0 0 16 8"
            className="absolute left-v2-x3-5 top-full fill-v2-bg-neutral-solid"
          >
            <path d="M0 0H16L8 8L0 0Z" />
          </svg>
        </div>
      )}
      <div className="flex w-full items-center gap-v2-x2">
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`${text}, ${label.romiSheet}`}
          onClick={onOpen}
          className="pointer-events-auto flex min-w-0 flex-1 items-center gap-v2-x2-5 rounded-v2-full border border-v2-stroke-neutral-muted bg-v2-bg-layer-floating py-v2-x2 pl-v2-x2 pr-v2-x4 text-left text-v2-t4 font-v2-medium text-v2-fg-neutral shadow-v2-s2 active:bg-v2-bg-layer-floating-pressed"
        >
          <RomiAvatar size="md" />
          <span className="min-w-0 flex-1 truncate">{text}</span>
        </button>
        {trailing}
      </div>
    </div>
  );
}

/**
 * UI 28-04 B(12-13 Ted): 그날 첫 다녀왔어요 뒤 로미 한 줄 + 한 줄 기록 칸(Figma 3986:51034).
 * 칸을 누르지 않으면 부르는 쪽이 6초 뒤 접는다. 칸을 누르면 접히지 않는다(B-2). 남기기는 그 부스 메모로 들어간다.
 * 건너뛸 수 있다(닫기). 다녀왔어요는 그대로 남고, 되돌리기는 다녀왔어요를 되돌린다.
 */
export function VisitRecordCard({
  title,
  placeholder,
  labels,
  initial,
  onSave,
  onUndo,
  onClose,
  onTouch,
}: {
  title: string;
  placeholder: string;
  /** 로미 말 라이브러리 memo-prompt 라벨(undo, skip, save). */
  labels: Record<string, string>;
  initial: string;
  onSave: (text: string) => void;
  onUndo: () => void;
  onClose: () => void;
  /** 칸을 눌러 쓰기 시작했을 때(접힘을 멈춘다). */
  onTouch: () => void;
}) {
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);
  const writing = focused || text.trim() !== initial.trim();
  return (
    <section
      role="status"
      aria-live="polite"
      className="pointer-events-auto relative mt-v2-x5 flex flex-col gap-v2-x2 rounded-v2-r4 border border-v2-stroke-neutral-muted bg-v2-bg-layer-floating px-v2-x4 pb-v2-x3 pt-v2-x5 shadow-v2-s2"
    >
      <RomiAvatar size="md" className="absolute left-v2-x4 top-0 -translate-y-1/2" />
      <p className="text-v2-t5 font-v2-medium text-v2-fg-neutral">{title}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onSave(text);
        }}
        style={{
          borderWidth: focused ? "var(--roam-v2-stroke-width-s1-4)" : "var(--roam-v2-stroke-width-s1)",
        }}
        className={clsx(
          "flex min-h-v2-x12 w-full items-center gap-v2-x2 rounded-v2-r3 px-v2-x4 py-v2-x3",
          focused
            ? "border-v2-stroke-neutral-contrast bg-v2-bg-layer-floating"
            : "border-v2-bg-transparent bg-v2-bg-neutral-weak",
        )}
      >
        <input
          type="text"
          enterKeyHint="done"
          value={text}
          maxLength={MEMO_MAX}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => setText(e.target.value.slice(0, MEMO_MAX))}
          onFocus={() => {
            setFocused(true);
            onTouch();
          }}
          onBlur={() => setFocused(false)}
          className="min-w-0 flex-1 bg-v2-bg-transparent text-v2-t5 font-v2-medium text-v2-fg-neutral caret-v2-fg-brand outline-none placeholder:text-v2-fg-neutral-muted"
        />
        <span className="shrink-0 text-v2-t3 font-v2-medium text-v2-fg-neutral-muted tabular-nums">
          {text.length} / {MEMO_MAX}
        </span>
      </form>
      <div className="flex w-full items-center gap-v2-x2">
        <button
          type="button"
          onClick={onUndo}
          className="flex min-h-v2-x9 items-center rounded-v2-r2 px-v2-x3-5 text-v2-t4 font-v2-bold text-v2-fg-neutral-muted active:bg-v2-bg-transparent-pressed"
        >
          {labels.undo ?? label.undo}
        </button>
        <span className="flex-1" />
        {writing && text.trim() ? (
          <button
            type="button"
            // 칸에서 손을 떼기 전에 누른다(blur보다 먼저).
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onSave(text)}
            className="flex min-h-v2-x10 items-center rounded-v2-r2 bg-v2-bg-neutral-solid px-v2-x4 text-v2-t4 font-v2-bold text-v2-fg-on-neutral-solid active:bg-v2-bg-neutral-solid-pressed"
          >
            {labels.save}
          </button>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-v2-x9 items-center rounded-v2-r2 px-v2-x3-5 text-v2-t4 font-v2-bold text-v2-fg-neutral-muted active:bg-v2-bg-transparent-pressed"
          >
            {labels.skip ?? label.close}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * 28-08c 찾기 결과 없음: 서비스 안내 판 대신 로미가 말하는 카드(지도 아래 로미 줄 자리, 얼굴은 왼쪽).
 * 벌은 결과 없음이 처음 보일 때 한 번 고르고(글자를 칠 때마다 바꾸지 않는다), 검색어만 바꿔 채운다.
 */
export function SearchEmptyLine({ query, onClear }: { query: string; onClear: () => void }) {
  const [line] = useState(() => {
    const input = { vars: { q: query }, day: todayISO() };
    const p = romiPick("search-empty", input);
    if (p) romiShown(p, input);
    return p ? ROMI_LINES["search-empty"].items.flatMap((it) => it.lines).find((l) => l.id === p.line) : undefined;
  });
  if (!line) return null;
  return (
    <RomiCard
      title={renderRomiLine(line.text, { q: query })}
      sub={line.body ? renderRomiLine(line.body, { q: query }) : undefined}
      actions={[{ label: label.clearSearch, onClick: onClear, link: true }]}
    />
  );
}
