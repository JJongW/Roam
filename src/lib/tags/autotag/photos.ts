// 허락받은 사진을 claude에 보낼 그림으로 읽는다. 사진 주소는 brand_profile_field photos 값이고(사진 태그 assetId와 같은 값),
// 지금은 레포 public/ 아래 파일(/booths/...)만 읽는다. https 주소는 읽지 않는다(워커가 바깥 주소를 받아 오지 않게).
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { TaggerImage } from "./claude";

/** 한 브랜드에 보내는 사진 수. 사진마다 토큰이 들어서 앞 몇 장만. */
export const MAX_PHOTOS = 4;
/** 한 장 크기 상한(API 이미지 상한 5MB보다 작게). */
export const MAX_PHOTO_BYTES = 3_500_000;

const TYPES: Record<string, TaggerImage["mediaType"]> = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
};

/** public/ 안의 파일만. 못 읽으면 null과 이유. */
export function readLocalPhoto(publicDir: string, assetPath: string): { image: TaggerImage } | { why: string } {
  const p = assetPath.trim();
  if (!p.startsWith("/") || p.startsWith("//")) return { why: "레포 안 사진 주소가 아니에요" };
  const root = path.resolve(publicDir);
  const file = path.resolve(root, `.${p}`);
  if (!file.startsWith(root + path.sep)) return { why: "public 밖 주소예요" };
  const mediaType = TYPES[path.extname(file).toLowerCase()];
  if (!mediaType) return { why: "그림 형식이 아니에요" };
  if (!existsSync(file)) return { why: "파일이 없어요" };
  if (statSync(file).size > MAX_PHOTO_BYTES) return { why: "파일이 너무 커요" };
  return { image: { mediaType, base64: readFileSync(file).toString("base64") } };
}
