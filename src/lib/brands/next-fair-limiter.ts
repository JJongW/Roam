import { createRateLimiter } from "@/lib/api/rate-limit";

/** `/api/brands/next-fairs` 횟수 제한: IP마다 1분에 60번. 화면 하나가 한 번 부르는 읽기라 넉넉하다. 테스트가 reset()한다. */
export const nextFairLimiter = createRateLimiter({ limit: 60, windowMs: 60_000 });
