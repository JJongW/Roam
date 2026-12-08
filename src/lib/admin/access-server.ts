// 관리자 권한 검사 서버 입구(2026-12-08 PRD 인터뷰 13). 판정 규칙은 access.ts(순수).
// - API: lib/api/http.ts requireAdmin(permission)이 이 파일을 부른다(401 다음 403).
// - 페이지: checkAdminAccess(need)로 묻고 막혔으면 <AdminBlocked message>를 그린다(components/admin/admin-blocked.tsx).
// - 레이아웃: getAdminAccess()로 "읽기와 보고"와 표 없음 한 줄을 본다.
// 표 읽기는 요청 하나에 한 번이다(React cache). 던지지 않는다: 표를 못 읽으면 예전 규칙으로 판정한다.
import { cache } from "react";
import { getAdminActor } from "@/lib/api/http";
import { adminEmailAllowlist, adminEmailGateActive } from "@/lib/env";
import { getRepository } from "@/lib/repositories";
import { loadRoleTables, type RoleTablesLoad } from "./roles-service";
import { judgeAccess, resolveAdminAccess, type AdminAccess, type AdminCheckOptions, type AdminNeed } from "./access";

async function loadTables(): Promise<RoleTablesLoad> {
  try {
    return await loadRoleTables(await getRepository());
  } catch (e) {
    console.error("[admin/access] 저장소를 열지 못해 예전 규칙으로 판정해요", e);
    return { state: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/** 지금 요청의 관리자 권한. 문(isAdminAuthed)을 지난 뒤에만 부른다. */
export const getAdminAccess = cache(async (): Promise<AdminAccess> => {
  // 게이트가 꺼진 로컬 개발과 테스트는 지금처럼 연다. 쿠키도 표도 읽지 않는다(요청 밖에서 부르면 cookies()가 던진다).
  if (!adminEmailGateActive) return resolveAdminAccess({ email: null, allowlist: adminEmailAllowlist, gateActive: false, load: { state: "missing" }, env: process.env });
  const [email, load] = await Promise.all([getAdminActor(), loadTables()]);
  return resolveAdminAccess({
    allowlist: adminEmailAllowlist,
    email: email && email.includes("@") ? email : null,
    gateActive: adminEmailGateActive,
    load,
    env: process.env,
  });
});

export type AdminCheck = { ok: true; access: AdminAccess } | { ok: false; access: AdminAccess; message: string };

/** 권한 하나(또는 승인자 역할)를 묻는다. 페이지와 API가 같은 함수를 쓴다. 조건은 access.ts judgeAccess. */
export async function checkAdminAccess(need: AdminNeed, opts: AdminCheckOptions = {}): Promise<AdminCheck> {
  const access = await getAdminAccess();
  const r = judgeAccess(access, need, opts);
  return r.ok ? { ok: true, access } : { ok: false, access, message: r.message };
}
