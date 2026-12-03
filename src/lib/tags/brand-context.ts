// 태그 검토 화면과 자동 태깅이 쓰는 브랜드 하나의 재료: 사진과 공식 소개(브랜드 원문).
// 사진 허락 규칙은 아티클과 같다(lib/articles/facts.ts): 대표 사진 칸을 사람이 확인했고(reviewed, artist_confirmed)
// 그 박람회 회차에 사진 허락(granted, partial + account-photo나 sent-photo)이 있을 때만 허락된 사진이다.
// 태깅과 검토는 밖에 내보내지 않는 내부 일이라 허락 전 사진(수집한 주최 측 공개 사진 등)도 쓴다(12-03 Ted).
// 허락 전 사진은 unpermitted에 따로 적어 검토 화면이 "참고(허락 전)"로 표시한다.
import type { Repository } from "@/lib/repositories/types";
import { profileFieldId } from "@/lib/brands/profile";
import { isServablePhotoPath, PHOTO_FIELD_STATUSES, PHOTO_GRANT_STATUSES, PHOTO_USE_TOKENS } from "@/lib/articles/facts";
import type { ParticipantPermission, ProfileField } from "@/lib/types";

export interface BrandReviewMaterial {
  /** 사진 주소(사진 태그 assetId와 같은 값). 허락된 사진이 먼저, 허락 전 사진이 뒤에 온다. */
  photos: string[];
  /** photos 가운데 허락 전 사진. */
  unpermitted: string[];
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
  const items = photosField && Array.isArray(photosField.value) ? (photosField.value as { path?: unknown; scope?: unknown }[]) : [];
  const permitted =
    granted && photosField && PHOTO_FIELD_STATUSES.includes(photosField.status)
      ? items
          .filter((x) => typeof x.path === "string" && typeof x.scope === "string" && x.scope.trim() !== "" && isServablePhotoPath(x.path))
          .map((x) => (x.path as string).trim())
      : [];
  const unpermitted = [
    ...new Set(
      items
        .filter((x): x is { path: string } => typeof x.path === "string" && isServablePhotoPath(x.path))
        .map((x) => x.path.trim())
        .filter((p) => !permitted.includes(p)),
    ),
  ];
  const introField = byId.get(profileFieldId({ exhibitorId }, "intro"));
  const v = introField?.value as { original?: unknown } | string | undefined;
  const raw = typeof v === "string" ? v : typeof v?.original === "string" ? v.original : null;
  return { photos: [...permitted, ...unpermitted], unpermitted, intro: raw?.trim() || null };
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
