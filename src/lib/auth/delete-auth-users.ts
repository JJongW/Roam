import "server-only";
import { createServiceClient } from "@/lib/supabase/server";
import { dataMode } from "@/lib/env";

/**
 * Supabase auth 사용자를 지운다(본인 계정 삭제, 2026-11-16 결정 "바로 지우기").
 * 이미 없는 사용자는 성공으로 친다. 남은 실패 id를 돌려준다 — 데이터는 이미 지웠으니
 * 화면은 막지 않고, 라우트가 오류 로그로 남긴다.
 *
 * Apple 토큰 철회(App Store 5.1.1(v))는 여기가 아니라 DELETE /api/me가 계정 행을 지우기 전에
 * lib/auth/apple-revoke.ts로 한다(2026-12-13). Supabase는 auth 사용자를 지워도 Apple 토큰을 대신
 * 철회하지 않는다.
 */
export async function deleteAuthUsers(ids: string[]): Promise<string[]> {
  if (dataMode !== "supabase" || ids.length === 0) return [];
  const admin = createServiceClient().auth.admin;
  const failed: string[] = [];
  for (const id of ids) {
    const { error } = await admin.deleteUser(id);
    if (error && !/not.?found/i.test(error.message) && error.status !== 404) failed.push(id);
  }
  return failed;
}
