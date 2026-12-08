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
import { effectiveAccess } from "./roles";
import { TABLE_UNREADABLE, isApproverAdmin, isSlackLinked, mayPassApproverCheck, passesApproverCheck, slackApproversConfigured } from "./approver";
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

/**
 * 이 메일이 승인자 확인을 지나나(승인 버튼, 승인 API, 권한 바꾸기 화면). approver.ts passesApproverCheck와 같은 기준:
 * 슬랙이 설정돼 있으면 슬랙 연결자. 슬랙 0명이면 역할 표의 실효 역할이 승인자인 관리자(표가 아직 없으면 예전 규칙대로 관리자 누구나, 못 읽으면 아무도: 승인 멈춤).
 * 요청 밖(테스트)에서도 부를 수 있게 메일을 인자로 받는다.
 */
export async function isApproverActor(actor: string | null): Promise<boolean> {
  if (!mayPassApproverCheck(actor, adminEmailAllowlist, process.env)) return false;
  if (isSlackLinked(actor, process.env) || slackApproversConfigured(adminEmailAllowlist, process.env)) return true;
  const load = await loadTables();
  // 표가 아직 없으면(missing) 예전 규칙대로 관리자 누구나. 못 읽으면(error) 슬랙 0명이라 승인을 멈춘다(Ted 12-08).
  if (load.state === "missing") return true;
  if (load.state === "error") return passesApproverCheck(actor, adminEmailAllowlist, process.env, TABLE_UNREADABLE);
  const role = effectiveAccess({ email: actor!, approver: isApproverAdmin(actor, adminEmailAllowlist, process.env) }, load.tables).role;
  return passesApproverCheck(actor, adminEmailAllowlist, process.env, role);
}
