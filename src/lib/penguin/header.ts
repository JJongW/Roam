// Aside가 슬랙에서 헤더(Roam-design에서 도는 Claude Code 세션)에게 하는 말. 순수.
// 설계: docs/decisions/2026-12-11_우편펭귄-헤더-받은편지함.md, 형식: docs/slack/aside-penguin.md "4. 헤더에게 말하기"
//
// 헤더는 슬랙을 읽지 못하고 파일만 본다. 그래서 Aside의 `[헤더]` 글을 Vercel이 job 표(0052)에 penguin_header로 넣고,
// 맥 펭귄 워커가 집어 헤더 받은편지함 파일에 덧붙인다(header-inbox.ts). 마이그레이션은 없다(penguin_draft와 같은 표).
//
//   [헤더]
//   카드 3장 사진을 바꿔 달래요. 새 사진은 ...
//
// 첫 줄 맨 앞이 `[헤더]`면 이 형식이다(같은 줄 뒤에 바로 써도 된다). Aside가 붙이는 `[Aside]` 머리가 앞에 있어도 읽는다.
import { z } from "zod";
import type { Repository } from "@/lib/repositories/types";
import type { Job } from "@/lib/types";
import { unslack } from "./aside";

export const HEADER_HEAD = "[헤더]";
export const PENGUIN_HEADER_JOB = "penguin_header";
/** 파일 쓰기가 잠깐 막혀도(외장 디스크, 잠금) 넘어가게 넉넉히 다시 한다. */
export const PENGUIN_HEADER_MAX_ATTEMPTS = 5;
/** 받은 글 상한. job payload에 그대로 들어간다. */
export const HEADER_BODY_MAX = 20_000;
/** 넣은 뒤 그 글 스레드에 다는 한 줄. */
export const HEADER_HANDED_LINE = "헤더에게 넘겼어요.";

const HEAD_RE = /^\s*(?:\[Aside\]\s*)?\[헤더\]/i;

/** Aside 글이 `[헤더]` 형식이면 본문(머리를 뺀 것)을, 아니면 null. 본문이 비면 빈 문자열. */
export function parseHeaderMessage(text: string): string | null {
  const t = unslack(text);
  const m = HEAD_RE.exec(t);
  if (!m) return null;
  return [...t.slice(m[0].length).trim()].slice(0, HEADER_BODY_MAX).join("");
}

export const penguinHeaderJobSchema = z.object({
  body: z.string().min(1).max(HEADER_BODY_MAX),
  channel: z.string().min(1),
  ts: z.string().min(1),
  /** 스레드 답글이면 부모 ts, 채널 글이면 null. */
  threadTs: z.string().min(1).nullable(),
  /** 펭귄이 받은 시각(ISO). */
  receivedAt: z.string().min(1),
});

export type PenguinHeaderJob = z.infer<typeof penguinHeaderJobSchema>;

export async function enqueuePenguinHeaderJob(repo: Pick<Repository, "enqueueJob">, job: PenguinHeaderJob): Promise<Job> {
  return repo.enqueueJob({ type: PENGUIN_HEADER_JOB, payload: job, maxAttempts: PENGUIN_HEADER_MAX_ATTEMPTS });
}

/** 받은 시각을 KST `MM/DD HH:MM`으로. */
export function kstStamp(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 같은 글을 두 번 쓰지 않으려고 파일에서 찾는 출처 줄. */
export const sourceLine = (channel: string, ts: string) => `출처: ${channel}/${ts}`;

/** 받은편지함 블록 하나(끝 줄바꿈 포함). */
export function headerBlock(job: PenguinHeaderJob): string {
  return [`## [헤더] ${kstStamp(job.receivedAt)} (슬랙)`, job.body.trim(), sourceLine(job.channel, job.ts)].join("\n") + "\n";
}

export const HEADER_INBOX_PREAMBLE = [
  "# 헤더 받은편지함",
  "",
  "_우편펭귄 맥 워커가 #연락의 Aside `[헤더]` 글을 여기에 덧붙여요. 형식: Roam `docs/slack/aside-penguin.md` 4절._",
  "_같은 슬랙 글은 `출처:` 줄로 한 번만 써요. 읽고 처리한 블록은 헤더가 지우거나 옮겨도 돼요._",
  "",
].join("\n");
