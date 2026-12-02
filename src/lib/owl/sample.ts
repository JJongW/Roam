// `npm run owl -- --mock` 표본. mock 저장소에 지난 날짜의 앱 이벤트를 심어 메시지 모양을 본다.
// 숫자는 지어낸 것이다(정해 둔 씨앗으로 매번 같다). 운영 DB와 상관없다.
import { addDays } from "@/lib/tokki/dates";
import type { AppEventRow, NewAccount } from "@/lib/types";

type SampleRow = AppEventRow & { createdAt: string };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function owlSample(input: {
  exhibitionId: string;
  boothIds: string[];
  /** 박람회 기간. 이 앞 7일과 끝난 뒤 하루까지 이벤트를 만든다. */
  startDate: string;
  endDate: string;
}): { rows: SampleRow[]; accounts: NewAccount[] } {
  const rand = rng(20261202);
  const rows: SampleRow[] = [];
  const accounts: NewAccount[] = [];
  const booths = input.boothIds.slice(0, 20);
  let n = 0;
  const from = addDays(input.startDate, -7);
  const to = addDays(input.endDate, 1);
  // 기기 풀. 앞쪽 기기일수록 자주 다시 온다.
  const devices = { web: Array.from({ length: 60 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`), ios: Array.from({ length: 20 }, (_, i) => `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`) };
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const during = day >= input.startDate && day <= input.endDate;
    for (const platform of ["web", "ios"] as const) {
      const pool = devices[platform];
      const count = Math.round((during ? 0.45 : 0.12) * pool.length * (0.7 + rand() * 0.6));
      const used = new Set<number>();
      for (let k = 0; k < count; k++) {
        const idx = Math.min(pool.length - 1, Math.floor(rand() ** 1.6 * pool.length));
        if (used.has(idx)) continue;
        used.add(idx);
        const anonId = pool[idx];
        const at = (h: number) => new Date(`${day}T${String(h).padStart(2, "0")}:${String(Math.floor(rand() * 60)).padStart(2, "0")}:00+09:00`).toISOString();
        const hour = 10 + Math.floor(rand() * 9);
        const push = (name: string, extra: Partial<SampleRow> = {}) =>
          rows.push({
            eventId: `sample-${++n}`,
            name,
            clientTs: at(hour),
            createdAt: at(hour),
            platform,
            anonId,
            userId: null,
            exhibitionId: input.exhibitionId,
            boothId: null,
            props: {},
            ...extra,
          });
        if (platform === "ios") push("app_open", { exhibitionId: null });
        push("screen_view");
        if (platform === "ios") push("fair_open");
        push("map_load_result");
        const opens = Math.floor(rand() * 4);
        for (let o = 0; o < opens; o++) {
          const boothId = booths[Math.floor(rand() ** 2 * booths.length)];
          push("booth_card_open", { boothId });
          if (rand() < 0.4) push("heart_add", { boothId });
          if (during && rand() < 0.3) push("visit_mark", { boothId });
        }
        if (rand() < (platform === "web" ? 0.3 : 0.15)) push("search_submit");
        if (rand() < 0.2) {
          push("login_prompt_shown", { exhibitionId: null });
          if (rand() < 0.3) {
            push("login_complete", { exhibitionId: null });
            accounts.push({ id: `sample-user-${n}`, provider: platform === "ios" ? "apple_ios" : "google", createdAt: at(hour) });
          }
        }
      }
    }
  }
  return { rows, accounts };
}
