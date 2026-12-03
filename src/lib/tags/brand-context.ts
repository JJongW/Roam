// 태그 검토 화면 브랜드 하나의 재료: 허락된 사진과 공식 소개(브랜드 원문).
// 사진 허락 규칙은 아티클과 같다(lib/articles/facts.ts): 대표 사진 칸을 사람이 확인했고(reviewed, artist_confirmed)
// 그 박람회 회차에 사진 허락(granted, partial + account-photo나 sent-photo)이 있을 때만.
import type { Repository } from "@/lib/repositories/types";
import { profileFieldId } from "@/lib/brands/profile";
import { isServablePhotoPath, PHOTO_FIELD_STATUSES, PHOTO_GRANT_STATUSES, PHOTO_USE_TOKENS } from "@/lib/articles/facts";
import type { ParticipantPermission, ProfileField } from "@/lib/types";

export interface BrandReviewMaterial {
  /** 허락된 사진 주소(사진 태그 assetId와 같은 값). */
  photos: string[];
  /** 공식 소개 원문. 없으면 null. Roam이 고친 말투본(display)이 아니라 브랜드가 쓴 원문이다. */
  intro: string | null;
}

/** 순수: 칸과 허락으로 재료를 고른다. */
export function pickBrandMaterial(
  exhibitorId: string,
  fields: ProfileField[],
  permission: Pick<ParticipantPermission, "status" | "allowedUse"> | null,
): BrandReviewMaterial {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const photosField = byId.get(profileFieldId({ exhibitorId }, "photos"));
  const granted =
    !!permission &&
    PHOTO_GRANT_STATUSES.includes(permission.status) &&
    permission.allowedUse.some((u) => (PHOTO_USE_TOKENS as readonly string[]).includes(u));
  const photos =
    granted && photosField && PHOTO_FIELD_STATUSES.includes(photosField.status) && Array.isArray(photosField.value)
      ? (photosField.value as { path?: unknown; scope?: unknown }[])
          .filter((x) => typeof x.path === "string" && typeof x.scope === "string" && x.scope.trim() !== "" && isServablePhotoPath(x.path))
          .map((x) => (x.path as string).trim())
      : [];
  const introField = byId.get(profileFieldId({ exhibitorId }, "intro"));
  const v = introField?.value as { original?: unknown } | string | undefined;
  const raw = typeof v === "string" ? v : typeof v?.original === "string" ? v.original : null;
  return { photos, intro: raw?.trim() || null };
}

export async function loadBrandMaterial(
  repo: Repository,
  exhibitorId: string,
  participation: { participantId: string; exhibitionId: string } | null,
): Promise<BrandReviewMaterial> {
  const [fields, permissions] = await Promise.all([
    repo.listProfileFields({ exhibitorIds: [exhibitorId] }),
    participation ? repo.listParticipantPermissions(participation.exhibitionId) : Promise.resolve([]),
  ]);
  const permission = participation ? (permissions.find((p) => p.participantId === participation.participantId) ?? null) : null;
  return pickBrandMaterial(exhibitorId, fields, permission);
}
