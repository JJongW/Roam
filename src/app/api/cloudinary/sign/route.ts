import { NextResponse } from "next/server";
import { fail, getAdminActor, isAdminAuthed, ok, withErrorBoundary } from "@/lib/api/http";
import { getCurrentUser } from "@/lib/api/session";
import { cloudinarySignLimiter } from "@/lib/cloudinary-limiter";
import {
  BOOTH_FOLDER,
  hasCloudinary,
  resolveUploadFolder,
  signUpload,
} from "@/lib/cloudinary";

/**
 * Hand the browser a short-lived signature so it can upload a photo / short clip
 * directly to Cloudinary. The API secret stays server-side. An optional
 * `folder` key (allowlisted server-side) routes notes vs community uploads.
 *
 * 로그인한 분(쿠키나 iOS Bearer, `getCurrentUser`)이나 운영자 콘솔(관리자 쿠키, 편집 권한)만 받는다(Ted 12-08).
 * 예전엔 아무나 서명을 받아 우리 Cloudinary 계정에 올릴 수 있었다(비용, 한도 소진, 남의 글 호스팅).
 * - `booth` 폴더(부스 사진)는 운영자만. 방문객은 `notes`, `community`.
 * - 한 사람(방문객은 계정, 운영자는 메일)이 10분에 60번까지(`cloudinary-limiter.ts`). 넘으면 429 `RATE_LIMITED`.
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    if (!hasCloudinary)
      return fail("INTERNAL", "미디어 업로드가 설정되지 않았어요");
    let folderKey: string | undefined;
    try {
      const body = (await req.json()) as { folder?: string };
      folderKey = typeof body?.folder === "string" ? body.folder : undefined;
    } catch {
      // no body → default (community) folder
    }
    const folder = resolveUploadFolder(folderKey);

    const [user, admin] = await Promise.all([getCurrentUser(), adminCanEdit()]);
    if (!user && !admin) return fail("UNAUTHORIZED", "로그인이 필요해요");
    if (folder === BOOTH_FOLDER && !admin)
      return fail("FORBIDDEN", "부스 사진은 운영자만 올릴 수 있어요");

    // 운영자는 메일마다 따로 센다(공용 열쇠 하나면 한 사람이 다른 운영자 업로드까지 막는다). 게이트가 꺼진 로컬은 메일이 없다.
    const key = user ? `user:${user.id}` : `admin:${(await getAdminActor()) ?? "local"}`;
    if (!cloudinarySignLimiter.take([key]))
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: "잠시 뒤에 다시 올려 주세요" } },
        { status: 429, headers: { "Retry-After": "60" } },
      );

    return ok(signUpload(folder));
  });
}

/** 운영자 쿠키가 있고 역할 표로 편집 권한이 있는가. 운영자 콘솔(부스 사진)은 방문객 로그인 없이 이 길로 온다. */
async function adminCanEdit(): Promise<boolean> {
  if (!(await isAdminAuthed())) return false;
  const { checkAdminAccess } = await import("@/lib/admin/access-server");
  return (await checkAdminAccess("edit")).ok;
}
