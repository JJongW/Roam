/**
 * 주최 측 공개 사진을 부스 사진(booth.images)에 넣는 계획 — 순수. 파일을 읽거나 DB에 쓰지 않는다(scripts/organizer-photos.ts가 한다).
 *
 * 주최 측 참가사 상세에 걸린 제품 사진은 그 행사 부스의 사진이라 booth.images에 넣는다. 부스 상세와 목록, iOS가 같은 칸을 읽는다.
 * 브랜드 사진 칸(brand_profile_field photos)에 넣지 않는다: reviewed로 쓰면 아티클이 허락 사진으로 읽고(lib/articles/facts.ts),
 * collected로 쓰면 부스 화면에 나가지 않는다(lib/brands/booth-photos.ts). 허락 기록(participant_permission)도 쓰지 않는다(2026-12-08 Ted 결정).
 *
 * 규칙
 * - 빈 칸만 채운다. 운영 부스에 사진이 하나라도 있으면 건너뛴다(덮지 않음, 인입과 같은 규칙).
 * - 브랜드가 보내 준 사진이 있는 부스는 건너뛴다(브랜드 사진 먼저, 2026-12-04 Ted). 부스 화면은 대표 브랜드의 사람이 확인한
 *   사진 칸을 booth.images 앞에 붙이니(lib/brands/booth-photos.ts) 주최 측 사진은 브랜드 사진이 없는 부스에만 넣는다.
 * - 시설 칸(kind facility)과 운영에 없는 부스 번호는 건너뛴다.
 * - Storage 열쇠는 내용 해시라 다시 돌려도 같은 열쇠이고, 이미 있는 파일은 그대로 둔다.
 */
import { z } from "zod";
import type { Booth } from "@/lib/types";

export const ORGANIZER_PHOTOS_VERSION = "organizer-photos.v1";

const photoSchema = z
  .object({
    file: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    url: z.string().url(),
  })
  .strict();

export const organizerPhotosManifestSchema = z
  .object({
    version: z.literal(ORGANIZER_PHOTOS_VERSION),
    exhibitionSlug: z.string().min(1),
    /** 이미 있는 공개 버킷. 스크립트는 버킷을 만들지 않는다. */
    bucket: z.string().regex(/^[a-z0-9-]{3,63}$/),
    /** 버킷 안 앞머리, 예: organizer/craft-trend-fair-2026 */
    prefix: z.string().regex(/^[a-z0-9-]+(\/[a-z0-9-]+)*$/),
    /** 변경 이력 reason에 남는 출처 한 줄. */
    source: z.string().trim().min(1).max(200),
    maxPerBooth: z.number().int().min(1).max(10),
    booths: z
      .array(
        z
          .object({
            code: z.string().min(1),
            /** 주최 측 명단의 부스 이름. 드라이런이 운영 부스 이름과 대조해 보여 준다(맞추기는 번호로만). */
            name: z.string().optional(),
            sourceUrl: z.string().url(),
            photos: z.array(photoSchema),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export type OrganizerPhotosManifest = z.infer<typeof organizerPhotosManifestSchema>;

export type OrganizerPhotoAction = "fill" | "has-images" | "brand-photos" | "no-booth" | "facility" | "no-photos";

export interface OrganizerPhotoPlan {
  code: string;
  boothId: string | null;
  name: string | null;
  action: OrganizerPhotoAction;
  uploads: { file: string; sha256: string; key: string }[];
  /** action이 fill일 때 booth.images에 쓸 공개 주소(순서 그대로). */
  images: string[];
  /** action이 has-images일 때 운영에 이미 있는 사진 수. */
  existing: number;
}

export function organizerPhotoKey(prefix: string, code: string, sha256: string): string {
  return `${prefix}/${code.toLowerCase().replace(/[^a-z0-9-]/g, "-")}/${sha256.slice(0, 16)}.webp`;
}

export function planOrganizerPhotos(input: {
  manifest: OrganizerPhotosManifest;
  booths: Pick<Booth, "id" | "code" | "name" | "kind" | "images">[];
  publicUrl: (key: string) => string;
  /** 대표 브랜드에 브랜드가 보내 준 사진(사람이 확인한 사진 칸)이 있는 부스 id. */
  brandPhotoBoothIds?: ReadonlySet<string>;
}): OrganizerPhotoPlan[] {
  const { manifest, booths, publicUrl, brandPhotoBoothIds } = input;
  const byCode = new Map(booths.map((b) => [b.code, b]));
  return manifest.booths.map((m) => {
    const booth = byCode.get(m.code);
    const base = { code: m.code, boothId: booth?.id ?? null, name: booth?.name ?? null, uploads: [], images: [], existing: 0 };
    if (!booth) return { ...base, action: "no-booth" as const };
    if (booth.kind === "facility") return { ...base, action: "facility" as const };
    if (brandPhotoBoothIds?.has(booth.id)) return { ...base, action: "brand-photos" as const };
    const existing = (booth.images ?? []).filter((s) => typeof s === "string" && s.trim() !== "").length;
    if (existing > 0) return { ...base, action: "has-images" as const, existing };
    const seen = new Set<string>();
    const photos = m.photos.filter((p) => (seen.has(p.sha256) ? false : (seen.add(p.sha256), true))).slice(0, manifest.maxPerBooth);
    if (photos.length === 0) return { ...base, action: "no-photos" as const };
    const uploads = photos.map((p) => ({ file: p.file, sha256: p.sha256, key: organizerPhotoKey(manifest.prefix, m.code, p.sha256) }));
    return { ...base, action: "fill" as const, uploads, images: uploads.map((u) => publicUrl(u.key)) };
  });
}
