import { createRateLimiter } from "@/lib/api/rate-limit";

/**
 * `/api/cloudinary/sign` 횟수 제한: 한 사람(계정 id, 운영자는 한 묶음)마다 10분에 60번.
 * 메모 사진은 한 번에 4장, 부스 사진은 8장이라 보통 쓰임은 한참 아래다. 테스트가 reset()할 수 있게 라우트 밖에 둔다.
 */
export const cloudinarySignLimiter = createRateLimiter({ limit: 60, windowMs: 10 * 60_000 });
