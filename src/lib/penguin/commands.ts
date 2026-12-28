// 우편펭귄 명령 읽기. 순수, 결정적(이 파일은 LLM 없음).
//
// 2026-12-02 Ted: 펭귄을 대화형으로 바꿈(결정 1-A "정해 둔 명령만" 대체). 그래도 정해 둔 짧은 말은 먼저 여기 정규식으로
// 읽어 바로 실행한다(빠르고 결정적). 여기서 null인 말만 다른 길로 간다(어느 길인지는 handle.ts가 정한다):
//  - 초안 스레드(검토 중인 초안이 있음)면 "고칠 지시"로 맥 워커의 claude -p에 넘긴다(전과 같다)
//  - 그 밖이면 대화로 읽는다: 맥 워커의 claude -p가 의도 JSON을 고르고(intent.ts, chat.ts), 보드 상태 바꾸기는
//    바로 하고(2026-12-07 Ted, 되돌리기는 관리자 보드), 처리함, 보내기, 버리기는 [네] [아니요] 확인을 받은 뒤에만 실행한다. 여기 정규식으로 정확히 친 명령은 확인 없이 바로 실행한다.
//
// 문법(번호는 펭귄이 마지막으로 올린 목록의 번호):
//   목록 | 답 안 한 것 | 답 안 한 연락      답 안 한 연락을 번호 목록으로
//   2 초안 | 2 답장 써 줘 | 2 답장          2번 브랜드에 보낼 답장 초안(합니다체)
//   초안                                   (Aside가 올린 새 연락 스레드에서만) 그 연락의 답장 초안
//   2 허락 | 2 일부 허락 | 2 거절           현황판 상태 바꾸기
//   2 늦은 답                              카드 마감이나 행사 뒤에 온 답(2026-12-08 Ted). 답이 옴으로 세고 거절로는 안 센다
//   2 끝                                   받은 요청을 처리함으로(현황판 "처리함"). 요청이 없고 브랜드 말에 답할 게 없으면 "답할 것 없음"
//   보내                                   (초안 스레드에서) Aside에게 보내 달라고 넘기기
//   버리기                                 (초안 스레드에서) 초안 버리기
//   도움말                                 쓸 수 있는 말
// 근거: docs/decisions/2026-12-02_우편펭귄-대화.md "명령표"
import type { BrandContactStatus } from "@/lib/types";

export type PenguinStatusWord = "허락" | "일부 허락" | "거절" | "늦은 답";

export const STATUS_WORD: Record<PenguinStatusWord, BrandContactStatus> = {
  허락: "granted",
  "일부 허락": "partial",
  거절: "declined",
  "늦은 답": "late",
};

export type PenguinCommand =
  | { kind: "list" }
  | { kind: "draft"; no: number | null }
  | { kind: "status"; no: number; status: BrandContactStatus; word: PenguinStatusWord }
  | { kind: "done"; no: number }
  | { kind: "send" }
  | { kind: "discard" }
  | { kind: "help" };

/** 슬랙이 바꿔 보내는 글자를 되돌린다(전각 숫자, &amp;, 서식 기호, 끝 문장부호). */
export function normalizeCommandText(text: string): string {
  return text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/<@[A-Z0-9]+>/g, " ") // 펭귄을 부른 멘션은 뺀다
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?。~]+$/, "")
    .trim();
}

const LIST = /^(목록|답 ?안 ?한 ?(것|거|연락)(들)?( 보여 ?줘(요)?)?)$/;
const DRAFT = /^(\d{1,3})\s*번?\s*(초안|답장( 써 ?줘(요)?| 써 ?주세요)?)$/;
const DRAFT_HERE = /^(초안|답장( 써 ?줘(요)?| 써 ?주세요)?)$/;
const STATUS = /^(\d{1,3})\s*번?\s*(허락|일부 ?허락|거절|늦은 ?답)$/;
const DONE = /^(\d{1,3})\s*번?\s*(끝|처리함)$/;
const SEND = /^(보내|보내 ?줘(요)?|보내 ?주세요)$/;
const DISCARD = /^(버리기|버려|버려 ?줘(요)?|버려 ?주세요)$/;
const HELP = /^(도움말|명령|help)$/i;

/** 명령으로 읽히면 그 명령, 아니면 null. null을 어떻게 다룰지는 부르는 쪽이 정한다. */
export function parseCommand(text: string): PenguinCommand | null {
  const t = normalizeCommandText(text);
  if (!t || t.includes("\n")) return null;
  if (LIST.test(t)) return { kind: "list" };
  let m = DRAFT.exec(t);
  if (m) return { kind: "draft", no: Number(m[1]) };
  if (DRAFT_HERE.test(t)) return { kind: "draft", no: null };
  m = STATUS.exec(t);
  if (m) {
    const compact = m[2].replace(/\s+/g, "");
    const word = (compact === "일부허락" ? "일부 허락" : compact === "늦은답" ? "늦은 답" : m[2]) as PenguinStatusWord;
    return { kind: "status", no: Number(m[1]), status: STATUS_WORD[word], word };
  }
  m = DONE.exec(t);
  if (m) return { kind: "done", no: Number(m[1]) };
  if (SEND.test(t)) return { kind: "send" };
  if (DISCARD.test(t)) return { kind: "discard" };
  if (HELP.test(t)) return { kind: "help" };
  return null;
}

/** 못 알아들었을 때 같은 스레드에 보내는 한 줄. */
export const PENGUIN_HELP =
  "이렇게 써 주세요: `목록`(답 안 한 연락), `2 초안`(2번 답장 초안), `2 허락`, `2 일부 허락`, `2 거절`, `2 늦은 답`(마감이나 행사 뒤에 온 답), `2 끝`(요청 처리함이나 답할 것 없음). 초안 스레드에서는 `보내`, `버리기`, 아니면 고칠 점(예: `더 짧게`)을 써요.";
