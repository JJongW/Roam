"use client";

import { useState } from "react";
import { RomiAvatar } from "@/components/v2/romi-avatar";
import { BottomSheet } from "@/components/map-v2/bottom-sheet";
import { feedback as copy, label } from "@/lib/copy/v1";
import { deviceId } from "@/lib/analytics/app-track";
import { FEEDBACK_TEXT_MAX } from "@/lib/voc/schema";
import type { VocEntry } from "@/lib/types";

/**
 * 의견 보내기 시트(2026-12-08 시안 A 칸 하나). 입구 셋이 같이 쓴다: 설정(settings), 로미 시트(romi), 회고 끝(recap).
 * - 로그인을 묻지 않는다. 로그인한 분이면 서버가 계정 id를 붙인다.
 * - 화면 같이 보내기는 웹에서 받지 않는다(시안 질문 2).
 * - 보내지 못하면 적은 글을 그대로 둔다(다시 누르면 된다).
 * - 회고 끝에서 열어도 회고 글은 보내지 않는다. 이 칸에 적은 말만 보내기를 눌렀을 때 나간다(11-17 회고 글 기기만).
 */
export function FeedbackSheet({
  entry,
  exhibitionSlug,
  screen,
  onClose,
}: {
  entry: VocEntry;
  exhibitionSlug?: string;
  /** 연 자리의 화면 id(UI 7-01 등). */
  screen?: string;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "empty" | "failed" | "sent">("idle");

  const send = async () => {
    if (state === "sending") return;
    const body = text.trim();
    if (!body) {
      setState("empty");
      return;
    }
    setState("sending");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entry,
          text: body,
          platform: "web",
          exhibitionSlug,
          screen,
          deviceId: deviceId(),
        }),
      });
      setState(res.status === 201 ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  };

  const title = entry === "romi" ? copy.romiTitle : copy.title;

  if (state === "sent")
    return (
      <BottomSheet ariaLabel={copy.thanksTitle} onClose={onClose}>
        <div className="flex flex-col gap-v2-x1 font-v2-medium">
          <h2 className="text-v2-t7 font-v2-bold tracking-v2-card-title text-v2-fg-neutral">{copy.thanksTitle}</h2>
          <p className="text-v2-t4 text-v2-fg-neutral-muted">{copy.thanksBody}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex min-h-v2-x12 w-full items-center justify-center rounded-v2-field bg-v2-bg-neutral-solid text-v2-t5 font-v2-bold text-v2-fg-on-neutral-solid active:bg-v2-bg-neutral-solid-pressed"
        >
          {label.close}
        </button>
      </BottomSheet>
    );

  return (
    <BottomSheet ariaLabel={title} onClose={onClose} tall>
      {entry === "romi" ? (
        <div className="flex items-start gap-v2-x3">
          <RomiAvatar size="md" />
          <div className="flex min-w-0 flex-col gap-v2-x1 font-v2-medium">
            <h2 className="text-v2-t7 font-v2-bold tracking-v2-card-title text-v2-fg-neutral">{title}</h2>
            <p className="text-v2-t3 text-v2-fg-neutral-muted">{copy.romiLine}</p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-v2-x1 font-v2-medium">
          <h2 className="text-v2-t7 font-v2-bold tracking-v2-card-title text-v2-fg-neutral">{title}</h2>
          <p className="text-v2-t3 text-v2-fg-neutral-muted">{copy.body}</p>
        </div>
      )}
      <textarea
        autoFocus
        rows={5}
        maxLength={FEEDBACK_TEXT_MAX}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (state === "empty") setState("idle");
        }}
        placeholder={copy.placeholder}
        aria-label={copy.placeholder}
        className="min-h-v2-x28 w-full resize-none rounded-v2-field bg-v2-bg-neutral-weak p-v2-x4 text-v2-t5 text-v2-fg-neutral outline-none placeholder:text-v2-fg-placeholder"
      />
      {(state === "empty" || state === "failed") && (
        <p role="alert" className="text-v2-t3 font-v2-medium text-v2-fg-critical">
          {state === "empty" ? copy.empty : copy.failed}
        </p>
      )}
      <button
        type="button"
        onClick={send}
        disabled={state === "sending"}
        className="flex min-h-v2-x12 w-full items-center justify-center rounded-v2-field bg-v2-bg-brand-solid text-v2-t5 font-v2-bold text-v2-fg-on-brand-solid active:bg-v2-bg-brand-solid-pressed disabled:bg-v2-bg-neutral-weak disabled:text-v2-fg-neutral-muted"
      >
        {copy.send}
      </button>
    </BottomSheet>
  );
}
