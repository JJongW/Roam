// 카드뉴스 장 묶음 지문(0110). 서버와 CLI만 쓴다(node:crypto). 화면 코드는 계산된 값만 받는다.
// 장마다 sha256(card_news_preview.slide_sha256, ig:publish가 잰 것)을 순서대로 줄바꿈으로 이어 다시 sha256을 잰다.
// 장 하나가 바뀌거나, 순서가 바뀌거나, 장 수가 바뀌면 값이 달라진다.
import { createHash } from "node:crypto";

export function slidesBundleSha256(slideSha256: string[]): string {
  return createHash("sha256").update(slideSha256.join("\n")).digest("hex");
}
