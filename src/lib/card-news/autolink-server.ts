// 올라간 편 자동 잇기의 읽기와 쓰기(2026-12-22). 판단은 autolink.ts(순수). Vercel Cron /api/cron/card-news-autolink와
// 맥 launchd(worker/card-news-autolink.ts, 설치는 Ted 확인 뒤)가 같은 이 함수를 부른다.
//
// 인스타 게시물은 기존 로더(ig_token > env, lib/instagram/insights-server.ts getIgGraph)로만 읽는다. 토큰은 결과와 로그에 싣지 않는다.
// 게시물을 못 읽어도 올릴 시각 채우기와 보드 맞추기는 한다(그 결과에 mediaError가 남는다).
import type { Repository } from "@/lib/repositories/types";
import type { GraphGet } from "@/lib/instagram/insights";
import { planContactAction } from "@/lib/brands/contact-actions";
import { applyChecklist } from "@/lib/brands/contact";
import { getOutreachStore, subjectsFromGraph } from "@/lib/brands/outreach-store";
import { todayISO } from "@/lib/exhibition/current";
import { CARD_NEWS_EPISODE_ENTITY, episodeFieldDiffs } from "./admin-edits";
import {
  AUTOLINK_ACTOR,
  AUTOLINK_SOURCE,
  activeExhibitionIds,
  planBoardWants,
  planEpisodeFixes,
  thanksLog,
  type BoardWant,
  type IgMedia,
} from "./autolink";
import type { CardNewsEpisode } from "@/lib/types";

export interface AutoLinkReport {
  apply: boolean;
  /** 고친(드라이런이면 고칠) 편 수. */
  episodes: number;
  /** 보드에서 켠(켤) 칸 수. */
  board: number;
  lines: string[];
  notes: string[];
  /** 인스타 게시물을 못 읽은 이유. 읽었으면 null. 토큰 글자는 싣지 않는다. */
  mediaError: string | null;
  /** 보드를 못 맞춘 이유(연락 표가 없거나 읽기 실패). 맞췄으면 null. */
  boardError: string | null;
}

/** 우리 계정 최근 게시물 30개(admin-sync.ts와 같은 수). */
export async function fetchRecentMedia(get: GraphGet): Promise<IgMedia[]> {
  const r = (await get("/me/media", { fields: "id,permalink,timestamp,caption", limit: "30" })) as { data?: IgMedia[] };
  return (r.data ?? []).filter((m) => m && m.id && m.permalink && m.timestamp);
}

export function autoLinkSummary(r: AutoLinkReport): string {
  const head = `${r.apply ? "" : "드라이런, "}편 ${r.episodes}개, 보드 ${r.board}칸`;
  const tail = [r.mediaError && `게시물 못 읽음: ${r.mediaError}`, r.boardError && `보드 못 맞춤: ${r.boardError}`].filter(Boolean);
  return tail.length ? `${head}. ${tail.join(". ")}` : head;
}

export async function runCardNewsAutoLink(opts: {
  repo: Repository;
  /** 인스타 읽기. null이면 토큰이 없는 것. */
  graph: GraphGet | null;
  apply: boolean;
  nowMs?: number;
}): Promise<AutoLinkReport> {
  const { repo, apply } = opts;
  const nowMs = opts.nowMs ?? Date.now();
  const report: AutoLinkReport = { apply, episodes: 0, board: 0, lines: [], notes: [], mediaError: null, boardError: null };

  let media: IgMedia[] = [];
  if (!opts.graph) report.mediaError = "인스타 토큰이 없어요";
  else {
    try {
      media = await fetchRecentMedia(opts.graph);
    } catch (e) {
      // graphGetter가 오류 문장에서 토큰 글자를 지운다. 그래도 첫 줄만 싣는다.
      report.mediaError = (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);
    }
  }

  const all = await repo.listCardNewsEpisodes();
  const active = activeExhibitionIds(all, nowMs);
  // 편 고치기는 읽기가 가벼워 전부 본다(끝난 행사의 빈 media id, 빈 올릴 시각도 한 번 채워진다). 보드는 볼 박람회만.
  const { fixes, notes } = planEpisodeFixes(all, media, nowMs);
  const after = new Map(all.map((e) => [e.id, e]));
  for (const f of fixes) {
    report.episodes++;
    report.lines.push(...f.lines);
    if (apply) {
      const ep = await repo.updateCardNewsEpisode(f.episode.id, f.patch);
      if (!ep) {
        report.notes.push(`${f.episode.no}편이 그사이 사라졌어요`);
        continue;
      }
      await repo.recordChange({
        entity: CARD_NEWS_EPISODE_ENTITY,
        entityId: f.episode.id,
        scopeId: f.episode.exhibitionId,
        source: AUTOLINK_SOURCE,
        actor: AUTOLINK_ACTOR,
        fieldDiffs: episodeFieldDiffs(f.episode, f.patch),
      });
      after.set(ep.id, ep);
    } else {
      after.set(f.episode.id, { ...f.episode, ...f.patch } as CardNewsEpisode);
    }
  }
  report.notes.push(...notes);

  // 보드 맞추기. 연락 표(STEP 1)가 없으면 옛 부스 키로 돌아가고, 부스 없는 줄은 저장이 막힌다(그 줄만 건너뛴다).
  try {
    const eps = [...after.values()].filter((e) => active.has(e.exhibitionId));
    const wants = planBoardWants(eps);
    const pids = [...new Set(eps.flatMap((e) => e.brands.map((b) => b.participantId)))];
    if (pids.length) {
      const graph = await repo.loadExhibitorGraph();
      const store = await getOutreachStore(repo);
      const subjects = subjectsFromGraph(graph, pids);
      const states = await store.read(subjects);
      const nameOf = new Map(graph.participants.map((p) => [p.id, p.displayName]));
      const today = todayISO();
      for (const subject of subjects) {
        const st = states.get(subject.participantId);
        if (!st) continue;
        const acts: BoardWant[] = [...(wants.get(subject.participantId) ?? [])];
        const thanks = thanksLog(st.logs);
        if (thanks && !st.view.checklist["thanks-sent"])
          acts.push({ action: { type: "toggle-check", key: "thanks-sent", on: true }, why: `기록: ${thanks.summary.slice(0, 50)}` });
        let view = st.view;
        const done: string[] = [];
        for (const { action, why } of acts) {
          const plan = planContactAction(view, action, { today, logs: st.logs });
          // 이미 돼 있으면 건너뛴다. card-confirm은 늘 ok라 바뀔 칸이 없을 때 여기서 거른다(10분마다 기록이 쌓이지 않게).
          if (!plan.ok || Object.keys(plan.patch).length === 0) continue;
          if (!st.writable) {
            report.notes.push(`${nameOf.get(subject.participantId) ?? subject.participantId}: 부스가 없어 보드에 저장할 수 없어요`);
            break;
          }
          done.push(`${plan.log.summary}(${why})`);
          report.board++;
          if (apply) {
            const r = await store.apply(subject, plan, AUTOLINK_ACTOR);
            if (!r.ok) {
              report.notes.push(`${nameOf.get(subject.participantId) ?? subject.participantId}: ${r.reason}`);
              break;
            }
            view = r.state.view;
          } else {
            // 드라이런: 같은 회차의 다음 동작이 앞 동작 위에서 판단하도록 화면 값만 맞춘다.
            view = {
              ...view,
              ...(plan.patch.checklist ? { checklist: applyChecklist(view.checklist, plan.patch.checklist, new Date(nowMs).toISOString()) } : {}),
              ...(plan.patch.allowedUse ? { allowedUse: plan.patch.allowedUse } : {}),
            };
          }
        }
        if (done.length) report.lines.push(`${nameOf.get(subject.participantId) ?? subject.participantId}: ${done.join(", ")}`);
      }
    }
  } catch (e) {
    report.boardError = (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);
  }
  return report;
}
