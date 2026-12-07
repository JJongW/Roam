import { createRateLimiter } from "@/lib/api/rate-limit";

/** `/api/feedback` 횟수 제한: IP와 기기마다 10분에 5번. 테스트가 reset()할 수 있게 라우트 밖에 둔다. */
export const feedbackLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000 });
