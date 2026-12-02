import "server-only";
import type { Repository } from "@/lib/repositories/types";
import { listItems, listText } from "./format";
import { loadUnanswered } from "./inbox";
import type { PenguinStore } from "./store";

/**
 * 매일 아침 한 통: 답 안 한 연락 요약(2026-12-02 Ted). 대화 목록(`목록`)과 같은 글과 같은 번호다.
 * 올린 글 아래 스레드에서 `2 초안`처럼 바로 이어 쓸 수 있게 번호를 그 글 ts로 저장한다.
 * 0건이면 보내지 않는다(아무 일 없는 날 #연락을 비워 둔다).
 */
export async function runPenguinMorning(deps: {
  repo: Repository;
  store: PenguinStore;
  today: string;
  post: (input: { text: string }) => Promise<{ channel: string; ts: string }>;
}): Promise<{ count: number; posted: boolean }> {
  const items = await loadUnanswered(deps.repo, deps.today);
  if (!items.length) return { count: 0, posted: false };
  const r = await deps.post({ text: listText(items, { morning: true }) });
  await deps.store.saveList(r.channel, r.ts, listItems(items));
  return { count: items.length, posted: true };
}
