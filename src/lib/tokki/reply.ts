// 추천안 스레드 답장 → 할 일 고치기. 순수, 결정적(LLM 없음, 2026-12-02 Ted).
//
// 문법(한 줄에 하나, 여러 줄이면 줄마다):
//   2 12/10                 2번 마감을 12/10로
//   3 빼기                  3번 지우기
//   + 굿즈 사진 받기 12/12   새 할 일(마감 12/12)
// 한 줄이라도 못 알아들으면 그 답장 전체를 반영하지 않는다(반만 고쳐지면 Ted가 무엇이 됐는지 다시 봐야 한다).
import { md, resolveMonthDay } from "./dates";
import type { OpsTask } from "@/lib/types";

export type ReplyCommand =
  | { kind: "due"; no: number; dueOn: string }
  | { kind: "remove"; no: number }
  | { kind: "add"; title: string; dueOn: string };

export type ParseResult = { ok: true; commands: ReplyCommand[] } | { ok: false; line: string };

/** 못 알아들은 답장에 같은 스레드로 보내는 한 줄. */
export const TOKKI_REPLY_HELP =
  "이렇게 써 주세요: `2 12/10`(2번 마감 바꾸기), `3 빼기`(3번 지우기), `+ 굿즈 사진 받기 12/12`(할 일 더하기). 한 줄에 하나씩이에요.";

/** 슬랙이 바꿔 보내는 글자를 되돌린다(전각 숫자와 기호, &amp; 같은 이스케이프, 서식 기호). */
function normalize(line: string): string {
  return line
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[／]/g, "/")
    .replace(/[＋]/g, "+")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const DUE = /^(\d{1,3})\s*(?:번)?\s+(\d{1,2})\s*\/\s*(\d{1,2})$/;
const REMOVE = /^(\d{1,3})\s*(?:번)?\s*빼기$/;
const ADD = /^\+\s*(.+?)\s+(\d{1,2})\s*\/\s*(\d{1,2})$/;

export function parseReply(text: string, today: string): ParseResult {
  const lines = text
    .split(/\r?\n/)
    .map(normalize)
    .filter(Boolean);
  if (!lines.length) return { ok: false, line: "" };
  const commands: ReplyCommand[] = [];
  for (const line of lines) {
    let m = DUE.exec(line);
    if (m) {
      const dueOn = resolveMonthDay(Number(m[2]), Number(m[3]), today);
      if (!dueOn) return { ok: false, line };
      commands.push({ kind: "due", no: Number(m[1]), dueOn });
      continue;
    }
    m = REMOVE.exec(line);
    if (m) {
      commands.push({ kind: "remove", no: Number(m[1]) });
      continue;
    }
    m = ADD.exec(line);
    if (m) {
      const dueOn = resolveMonthDay(Number(m[2]), Number(m[3]), today);
      const title = m[1].trim();
      if (!dueOn || !title || title.length > 120) return { ok: false, line };
      commands.push({ kind: "add", title, dueOn });
      continue;
    }
    return { ok: false, line };
  }
  return { ok: true, commands };
}

/** 저장소에 할 일. 워커가 순서대로 실행한다. */
export type ReplyOp =
  | { kind: "update"; taskId: string; dueOn: string }
  | { kind: "delete"; taskId: string }
  | { kind: "create"; title: string; dueOn: string; slackNo: number };

export type PlanResult = { ok: true; ops: ReplyOp[]; summary: string[] } | { ok: false; message: string };

/**
 * 명령을 그 스레드의 할 일에 맞춰 본다. 없는 번호가 하나라도 있으면 아무것도 하지 않는다.
 * 새 할 일 번호는 지금까지 쓴 가장 큰 번호 다음이다(지운 번호를 다시 쓰지 않는다 — 지난 답장과 헷갈린다).
 */
export function planReply(commands: ReplyCommand[], threadTasks: Pick<OpsTask, "id" | "slackNo" | "title">[]): PlanResult {
  const byNo = new Map<number, Pick<OpsTask, "id" | "slackNo" | "title">>();
  for (const t of threadTasks) if (t.slackNo != null) byNo.set(t.slackNo, t);
  let nextNo = Math.max(0, ...byNo.keys()) + 1;
  const ops: ReplyOp[] = [];
  const summary: string[] = [];
  const removed = new Set<number>();
  for (const c of commands) {
    if (c.kind === "add") {
      ops.push({ kind: "create", title: c.title, dueOn: c.dueOn, slackNo: nextNo });
      summary.push(`${nextNo}번 ${c.title} 더함(${md(c.dueOn)}까지)`);
      nextNo += 1;
      continue;
    }
    const t = byNo.get(c.no);
    if (!t || removed.has(c.no)) return { ok: false, message: `${c.no}번은 이 목록에 없어요. ${TOKKI_REPLY_HELP}` };
    if (c.kind === "due") {
      ops.push({ kind: "update", taskId: t.id, dueOn: c.dueOn });
      summary.push(`${c.no}번 마감 ${md(c.dueOn)}`);
    } else {
      ops.push({ kind: "delete", taskId: t.id });
      summary.push(`${c.no}번 뺌`);
      removed.add(c.no);
    }
  }
  return { ok: true, ops, summary };
}
