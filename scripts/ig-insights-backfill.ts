/**
 * 손으로 모은 인스타 성과 스냅숏(Roam-design docs/content/engine/performance/snapshots/2026-10-20.json, 2026-10-21.json)을
 * 0088 표(ig_account_daily, ig_media_snapshot)에 한 번 옮긴다.
 *
 *   npm run ig:insights-backfill -- <파일.json> [<파일.json> ...]            드라이런(기본): 옮길 줄만 찍는다
 *   npm run ig:insights-backfill -- <파일.json> [<파일.json> ...] --apply    운영 DB에 쓴다
 *
 * 여러 번 돌려도 같다: 게시물 줄은 (media_id, 읽은 시각)이 같으면 건너뛰고, 계정 숫자는 그날 줄을 덮는다.
 * 같은 날 cron이 이미 쓴 계정 줄이 있으면 덮지 않는다(나중에 읽은 숫자가 맞다).
 * Graph API는 부르지 않는다. .env는 --apply일 때만 읽고, 키 값은 출력하지 않는다.
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { mediaIdsByPermalink, rowsFromSnapshotFile, type IgAccountDay, type IgMediaSnapshot } from "@/lib/instagram/insights";
import { createSupabaseInsightsStore } from "@/lib/instagram/insights-store";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const files = args.filter((a) => !a.startsWith("--"));

async function main(): Promise<number> {
  if (!files.length) {
    console.log("사용법: npm run ig:insights-backfill -- <스냅숏.json> [...] [--apply]");
    return 1;
  }
  const days: IgAccountDay[] = [];
  const snaps: IgMediaSnapshot[] = [];
  const raws: unknown[] = [];
  for (const f of files) {
    try {
      raws.push(JSON.parse(await readFile(f, "utf8")));
    } catch {
      console.log(`✗ ${f}: JSON을 읽지 못했어요`);
      return 1;
    }
  }
  // 10-20 파일엔 mediaId가 없다. 같이 넘긴 파일들의 같은 게시물 주소로 찾는다.
  const byPermalink = mediaIdsByPermalink(raws);
  for (const [i, f] of files.entries()) {
    const r = rowsFromSnapshotFile(raws[i], byPermalink);
    if (!r.ok) {
      console.log(`✗ ${basename(f)}: ${r.reason}`);
      return 1;
    }
    const when = r.media[0]?.fetchedAt ?? r.account?.fetchedAt ?? "읽은 시각 기록 없음";
    console.log(
      `${basename(f)}: 읽은 시각 ${when}${r.approxTime ? "(파일엔 날짜뿐이라 그날 정오로 둠)" : ""}, 팔로워 ${r.account?.followers ?? "기록 없음"}, 게시물 ${r.media.length}개`,
    );
    for (const m of r.media) {
      const reach = m.metrics.reach ?? "기록 없음";
      console.log(`  ${m.mediaId} 게시 ${m.postedAt.slice(0, 16)} ${m.ageHours}시간 도달 ${reach}${m.insightsError ? ` (오류: ${m.insightsError})` : ""}`);
    }
    if (r.skipped.length) console.log(`  media id를 찾지 못해 건너뜀: ${r.skipped.join(", ")}`);
    if (r.account) days.push(r.account);
    snaps.push(...r.media);
  }

  if (!APPLY) {
    console.log(`드라이런이에요. 계정 ${days.length}줄, 게시물 ${snaps.length}줄을 옮길 수 있어요. --apply를 붙이면 운영 DB에 써요.`);
    return 0;
  }

  try {
    process.loadEnvFile();
  } catch {
    /* .env 없음 */
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.log("✗ 운영 DB 키가 없어요: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
    return 1;
  }
  const store = createSupabaseInsightsStore(createClient(url, key));
  const existing = new Set((await store.listAccountDays(days.map((d) => d.day).sort()[0] ?? "9999-12-31")).map((d) => d.day));
  let wroteDays = 0;
  for (const d of days) {
    if (existing.has(d.day)) {
      console.log(`  계정 ${d.day}: 이미 있어 건너뛰어요`);
      continue;
    }
    await store.upsertAccountDay(d);
    wroteDays++;
  }
  const wrote = await store.addMediaSnapshots(snaps);
  console.log(`썼어요. 계정 ${wroteDays}줄, 게시물 ${wrote}줄(이미 있던 줄은 건너뜀)`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e: unknown) => {
    console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
