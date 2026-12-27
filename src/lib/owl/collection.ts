// 지표부엉이 즉시 경보: 플랫폼 전체 앱 이벤트가 끊겼나(기획서 03 §6 "즉시 경보"). npm run owl -- --watch가 3시간마다 본다.
// 2026-12-22 Ted 결정(부엉이 1차). 설계: docs/decisions/2026-12-22_비버-부엉이-1차.md
//
// 읽기는 플랫폼마다 count head 한 번(줄을 받지 않는다). 지난 DOWN_HOURS시간 동안 0건이면 끊긴 것으로 본다.
// 끊기면 #지표에 플랫폼마다 메시지 하나(upsert)와 두 사람 멘션, 복구될 때까지 하루 한 번 스레드로 다시 부른다. 복구되면 "해소됨"으로 닫는다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { kstStamp } from "@/lib/slack/ack";
import { OWL_PLATFORMS, PLATFORM_LABEL, type OwlPlatform } from "./events";

/**
 * 몇 시간 0건이면 끊긴 것으로 보나. 지금 사용자가 적어(MAU 4, 2026-12-13) 밤사이 몇 시간 0건은 흔하다.
 * 24시간으로 두면 하루 안 되는 끊김은 못 잡지만 밤마다 헛경보가 나지 않는다. 사용자가 늘면 줄인다(OWL_DOWN_HOURS).
 */
export const DOWN_HOURS = 24;

export const DOWN_KIND = "owl-down";

export async function countRecentAppEvents(db: SupabaseClient, platform: OwlPlatform, sinceIso: string): Promise<number> {
  const { count, error } = await db
    .from("analytics_event")
    .select("id", { count: "exact", head: true })
    .eq("type", "app")
    .eq("platform", platform)
    .gte("created_at", sinceIso);
  if (error) throw new Error(`앱 이벤트 수(${platform}): ${error.message}`);
  if (typeof count !== "number") throw new Error(`앱 이벤트 수(${platform}): 숫자가 오지 않았어요`);
  return count;
}

export interface DownPlan {
  platform: OwlPlatform;
  state: "down" | "ok" | "skip";
  /** down이면 상태 메시지, ok면 해소 문구. */
  text: string;
  /** down일 때 부르며 스레드에 다는 한 줄. */
  line: string;
}

export function collectionPlans(counts: Record<OwlPlatform, number | null>, hours: number, nowMs: number): DownPlan[] {
  return OWL_PLATFORMS.map((p) => {
    const n = counts[p];
    const label = PLATFORM_LABEL[p];
    if (n === null) return { platform: p, state: "skip", text: "", line: "" };
    if (n > 0) return { platform: p, state: "ok", text: `수집 끊김 ${label}: 해소됨(${kstStamp(nowMs)}, 지난 ${hours}시간 ${n}건)`, line: "" };
    return {
      platform: p,
      state: "down",
      text: `*수집 끊김 의심: ${label}* 지난 ${hours}시간 받은 앱 이벤트 0건(확인 ${kstStamp(nowMs)})`,
      line: `${label} 앱 이벤트가 ${hours}시간째 0건이에요. 수집이 끊겼는지 확인해 주세요.`,
    };
  });
}
