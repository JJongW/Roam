import "server-only";
import type { Repository } from "@/lib/repositories/types";
import { listItems, listText, sameListText, sameParticipants } from "./format";
import { loadUnanswered } from "./inbox";
import type { PenguinStore } from "./store";

/**
 * 매일 아침 한 통: 답 안 한 연락 요약(2026-12-02 Ted). 대화 목록(`목록`)과 같은 글과 같은 번호다.
 * 올린 글 아래 스레드에서 `2 초안`처럼 바로 이어 쓸 수 있게 번호를 그 글 ts로 저장한다.
 * 0건이면 보내지 않는다(아무 일 없는 날 #연락을 비워 둔다).
 * 그 채널의 지난 목록(penguin_list)과 같은 출전들이면 전체 목록 대신 한 줄만 올린다(2026-12-28 Ted).
 * 같은 글이 매일 쌓이면 새로 생긴 일이 묻힌다. 전체 목록은 `목록` 명령이 그대로 보여 준다.
 * channel을 모르면(예전 호출) 비교하지 않고 전체 목록을 올린다.
 */
export async function runPenguinMorning(deps: {
  repo: Repository;
  store: PenguinStore;
  today: string;
  /** 올릴 채널 id. 지난 목록을 찾을 때 쓴다. */
  channel?: string;
  post: (input: { text: string }) => Promise<{ channel: string; ts: string }>;
}): Promise<{ count: number; posted: boolean; repeated: boolean }> {
  const items = await loadUnanswered(deps.repo, deps.today);
  if (!items.length) return { count: 0, posted: false, repeated: false };
  const prev = deps.channel ? await deps.store.latestList(deps.channel, null) : null;
  const repeated = !!prev && sameParticipants(prev, items);
  const r = await deps.post({ text: repeated ? sameListText(items.length) : listText(items, { morning: true }) });
  // 한 줄만 올린 날도 번호를 저장한다(그 글 스레드에서 `2 초안`이 같은 번호로 이어진다).
  await deps.store.saveList(r.channel, r.ts, listItems(items));
  return { count: items.length, posted: true, repeated };
}
