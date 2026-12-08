import { isAdminAuthed } from "@/lib/api/http";
import { checkAdminAccess } from "@/lib/admin/access-server";
import type { AdminCheckOptions, AdminNeed } from "@/lib/admin/access";
import { AdminBlocked } from "./admin-blocked";

/**
 * 관리자 페이지 문(2026-12-08 PRD 인터뷰 13). 레이아웃은 페이지를 옮길 때 다시 돌지 않아서, 데이터를 읽는 페이지는
 * 자기 안에서 이걸 먼저 부른다. ADMIN_EMAILS 문(isAdminAuthed)과 역할 표 권한을 같이 본다.
 * 막혔으면 그릴 화면을, 되면 null을 돌려준다:
 * `const blocked = await adminPageGate(); if (blocked) return blocked;`
 * 승인자만 볼 화면은 `adminPageGate({ role: "approver" })`.
 */
export async function adminPageGate(need: AdminNeed = "read", opts?: AdminCheckOptions) {
  if (!(await isAdminAuthed())) return <AdminBlocked message="운영자 인증이 필요해요. 관리자 계정으로 다시 들어와 주세요" />;
  const r = await checkAdminAccess(need, opts);
  return r.ok ? null : <AdminBlocked message={r.message} />;
}
