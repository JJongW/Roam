import Link from "next/link";
import { isApproverAdmin } from "@/lib/admin/approver";
import { adminEmailAllowlist } from "@/lib/env";
import { approverSetup, botTokens, buildPeople, maskEmail, permissionsOf, type Allow } from "@/lib/admin/settings";
import { SettingsNav } from "@/components/admin/settings/settings-nav";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { getRepository } from "@/lib/repositories";
import { getAdminActor } from "@/lib/api/http";
import { loadRoleTables } from "@/lib/admin/roles-service";
import { accessIn, approverCount, noApprovers, ROLE_KEYS, ROLE_LABEL } from "@/lib/admin/roles";
import { canUndo } from "@/lib/admin/undo";
import type { ChangeRecord } from "@/lib/types";
import { PermissionSwitch, ResetOverrides, RoleSegment } from "@/components/admin/settings/role-controls";
import { UndoButton } from "@/components/admin/sales/sales-actions";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const metadata = { title: "관리자와 권한" };
export const dynamic = "force-dynamic";

const ALLOW: Record<Allow, { label: string; cls: string }> = {
  yes: { label: "할 수 있어요", cls: "bg-success/10 text-success" },
  no: { label: "못 해요", cls: "bg-secondary text-muted-foreground" },
  nobody: { label: "아무도 못 해요", cls: "bg-warning/10 text-warning" },
};

/**
 * 관리자 > 설정 > 관리자와 권한(2026-12-07 PRD 인터뷰 12, 시안 A). 사람을 고르면 지금 규칙으로 본 권한이 보여요.
 * 역할과 권한 표가 없어 읽기 전용이에요. 바꾸는 스위치는 결정 문서에 설계만 제안했어요.
 * 메일과 슬랙 id는 가린 값만, 토큰은 설정됨까지만 보여요.
 */
export default async function AdminSettingsPage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const people = buildPeople(adminEmailAllowlist, process.env);
  const { p } = await searchParams;
  const selected = people.find((x) => x.key === p) ?? people[0] ?? null;
  const tokens = botTokens(process.env);
  const setup = approverSetup(process.env);
  const repo = await getRepository();
  const [roleLoad, actor] = await Promise.all([loadRoleTables(repo), getAdminActor()]);
  const tables = roleLoad.state === "ok" ? roleLoad.tables : null;
  const canEdit = isApproverAdmin(actor, adminEmailAllowlist, process.env);
  // 첫 설정(승인자가 아무도 없어 관리자를 승인자로 보는 중)이면 자기 역할을 승인자로 정할 수 있게 둔다.
  const bootstrap = !!tables && noApprovers(people, tables);
  const isSelf = !!selected && !!actor && selected.email === actor.trim().toLowerCase() && !bootstrap;
  const access = tables && selected ? accessIn(selected, people, tables) : null;
  const lastApprover = !!(tables && !bootstrap && access?.role === "approver" && approverCount(people, tables) <= 1);
  let log: ChangeRecord[] | null = [];
  if (tables && selected) {
    try {
      log = await repo.listChanges({ entity: "admin_role", entityId: selected.email, limit: 10 });
    } catch (e) {
      console.error("[admin/settings] 변경 이력 읽기 실패", e);
      log = null;
    }
  }

  return (
    <div data-admin-wide className="grid gap-5">
      <SettingsNav current="/admin/settings" />
      <div>
        <h1 className="text-2xl font-bold">관리자와 권한</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {tables
            ? "들어오는 문은 지금처럼 ADMIN_EMAILS예요. 들어온 사람이 무엇을 할 수 있는지는 이 표가 정하고, 관리자 화면과 API가 이 표대로 막아요. 바꾸면 바로 저장되고 변경 이력에 남아요."
            : "지금 관리자 문은 ADMIN_EMAILS 메일 목록 하나라 역할이 없어요. 아래 권한은 지금 규칙으로 읽은 것이고, 여기서 바꾸지 않아요."}
        </p>
        {roleLoad.state === "missing" && (
          <p className="mt-1 text-xs text-warning">역할 표(0089)가 아직 운영에 없어서 보기만 해요. 0089를 적용하면 역할과 권한을 여기서 바꿀 수 있어요.</p>
        )}
        {roleLoad.state === "error" && <p className="mt-1 text-xs text-warning">역할 표를 읽지 못해서 보기만 해요. 잠시 뒤 새로 고쳐 주세요.</p>}
        {tables && !canEdit && <p className="mt-1 text-xs text-muted-foreground">권한은 슬랙 승인자와 이어진 관리자만 바꿀 수 있어요. 지금은 보기만 해요.</p>}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-2xl border border-border bg-card" role="list" aria-label="사람">
          <div className="grid grid-cols-[1fr_6rem_6rem] gap-3 bg-secondary px-4 py-2 text-[11px] font-bold text-muted-foreground">
            <span>사람</span>
            <span>관리자</span>
            <span>{tables ? "역할" : "승인자"}</span>
          </div>
          {people.length === 0 && <p className="px-4 py-6 text-sm text-muted-foreground">ADMIN_EMAILS가 비어 있어요. 기록 없음</p>}
          {people.map((x) => (
            <Link
              key={x.key}
              role="listitem"
              href={`/admin/settings?p=${x.key}`}
              aria-current={selected?.key === x.key ? "true" : undefined}
              className={cn(
                "grid grid-cols-[1fr_6rem_6rem] items-center gap-3 border-t border-border px-4 py-2.5 text-sm hover:bg-secondary/60",
                selected?.key === x.key && "bg-primary/5",
              )}
            >
              <span className="truncate font-semibold">{maskEmail(x.email)}</span>
              <span className={cn("text-xs", !x.admin && "text-muted-foreground")}>{x.admin ? "관리자" : "목록 밖"}</span>
              {tables ? (
                <span className="text-xs">
                  {ROLE_LABEL[accessIn(x, people, tables).role]}
                  {accessIn(x, people, tables).permissions.some((q) => q.override !== null) && (
                    <span className="ml-1 rounded bg-warning/10 px-1 text-[10px] text-warning">덮어씀</span>
                  )}
                </span>
              ) : (
                <span className={cn("text-xs", !x.approver && "text-muted-foreground")}>{x.approver ? "승인자" : "아님"}</span>
              )}
            </Link>
          ))}
          <div className="grid grid-cols-[1fr_6rem_6rem] items-start gap-3 border-t border-border px-4 py-2.5 text-sm">
            <span>
              <b className="block">봇 다섯과 워커</b>
              <small className="text-[11px] text-muted-foreground">
                {tokens.map((t) => `${t.label} ${t.set ? "토큰 설정됨" : "토큰 없음"}`).join(", ")}
              </small>
            </span>
            <span className="text-xs text-muted-foreground">봇</span>
            <span className="text-xs text-muted-foreground">슬랙 버튼은 승인자만</span>
          </div>
        </div>

        {selected && !tables ? (
          <Card className="grid content-start gap-3 p-5" aria-label="권한">
            <div>
              <span className="text-xs text-muted-foreground">권한 보기</span>
              <h2 className="text-lg font-bold">{maskEmail(selected.email)}</h2>
              <span className="text-xs text-muted-foreground">
                {selected.admin ? "관리자" : "관리자 목록 밖"}, 슬랙 {selected.slack ?? "연결 없음"}
                {selected.approver ? ", 승인자" : ""}
              </span>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] font-bold text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1.5">
                    할 일
                  </th>
                  <th scope="col" className="py-1.5">
                    지금
                  </th>
                </tr>
              </thead>
              <tbody>
                {permissionsOf(selected).map((r) => (
                  <tr key={r.what} className="border-t border-border align-top">
                    <td className="py-2 pr-3">
                      <b className="block">{r.what}</b>
                      <small className="text-[11px] text-muted-foreground">{r.rule}</small>
                    </td>
                    <td className="py-2">
                      <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold", ALLOW[r.allow].cls)}>{ALLOW[r.allow].label}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[11px] text-muted-foreground">권한을 사람마다 바꾸려면 역할 표와 승인이 필요해요. 지금은 보기만 해요.</p>
          </Card>
        ) : null}
        {selected && tables && access ? (
          <Card className="grid content-start gap-3 p-5" aria-label="권한">
            <div>
              <span className="text-xs text-muted-foreground">권한</span>
              <h2 className="text-lg font-bold">{maskEmail(selected.email)}</h2>
              <span className="text-xs text-muted-foreground">
                {selected.admin ? "관리자" : "관리자 목록 밖"}, 슬랙 {selected.slack ?? "연결 없음"}
                {access.roleFrom === "default" ? ". 역할 표에 줄이 없어 지금 규칙(승인자 연결)으로 읽었어요" : ""}
                {access.roleFrom === "bootstrap" ? ". 승인자가 아직 아무도 없어 관리자를 승인자로 보고 있어요. 먼저 내 역할을 승인자로 정해 주세요" : ""}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">역할</span>
              <RoleSegment
                person={selected.key}
                role={access.role}
                roles={ROLE_KEYS.map((k) => ({ key: k, label: ROLE_LABEL[k] }))}
                disabled={!canEdit || lastApprover || isSelf}
              />
            </div>
            {(lastApprover || isSelf) && canEdit && (
              <small className="text-[11px] text-muted-foreground">
                {isSelf ? "자기 역할은 다른 승인자가 바꿔요(자기 권한 바꾸기를 끌 수 없어요)" : "마지막 승인자라 역할을 바꿀 수 없어요"}
              </small>
            )}
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] font-bold text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1.5">할 일</th>
                  <th scope="col" className="py-1.5">{ROLE_LABEL[access.role]} 기본값</th>
                  <th scope="col" className="py-1.5">이 사람</th>
                </tr>
              </thead>
              <tbody>
                {access.permissions.map((q) => {
                  // 표대로 막는다(인터뷰 13). 승인과 권한 바꾸기는 누가 눌렀는지 슬랙 id로 남겨서 슬랙 승인자 연결도 있어야 눌린다.
                  const rule = q.key === "approve" || q.key === "manage-roles" ? "표에서 켜도 슬랙 승인자와 이어진 관리자여야 눌려요(ADMIN_SLACK_USER_IDS)" : null;
                  const lock = q.key === "manage-roles" && q.effective && (isSelf || lastApprover);
                  return (
                    <tr key={q.key} className="border-t border-border align-top">
                      <td className="py-2 pr-3">
                        <b className="block">{q.what}</b>
                        {rule && <small className="text-[11px] text-muted-foreground">{rule}</small>}
                      </td>
                      <td className="py-2 pr-3 text-muted-foreground">{q.roleDefault ? "할 수 있어요" : "못 해요"}</td>
                      <td className="py-2">
                        <span className="flex items-center gap-2">
                          <PermissionSwitch person={selected.key} permission={q.key} what={q.what} checked={q.effective} disabled={!canEdit || lock} />
                          {q.override !== null && <span className="rounded bg-warning/10 px-1 text-[10px] text-warning">덮어씀</span>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="flex flex-wrap items-center gap-2">
              <ResetOverrides person={selected.key} disabled={!canEdit || !access.permissions.some((q) => q.override !== null)} />
              <span className="text-[11px] text-muted-foreground">바꾸면 바로 저장되고 변경 이력에 남아요</span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              이 표는 아직 다른 관리자 화면을 막지 않아요. 실제로 막는 규칙은 각 줄의 &quot;지금 실제 규칙&quot;이에요(다음 단계에서 이 표로 막아요).
            </p>
            <div className="grid gap-1.5 border-t border-border pt-3">
              <b className="text-xs">변경 이력</b>
              {log === null ? (
                <span className="text-xs text-muted-foreground">변경 이력을 읽지 못했어요</span>
              ) : log.length === 0 ? (
                <span className="text-xs text-muted-foreground">기록 없음</span>
              ) : (
                log.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg bg-secondary px-3 py-2 text-[11px]">
                    <span>
                      <span className="text-muted-foreground">{c.createdAt.slice(5, 16).replace("T", " ")}</span>{" "}
                      {c.actor ? maskEmail(c.actor) : "누군지 기록 없음"}: {c.reason}
                    </span>
                    {canUndo(c) && <UndoButton changeId={c.id} disabled={!canEdit} />}
                  </div>
                ))
              )}
            </div>
          </Card>
        ) : null}
      </div>

      <section id="approver" aria-label="승인자 슬랙 연결" className="grid gap-2 rounded-2xl border border-border bg-card px-4 py-3">
        <b className="text-sm">승인자 슬랙 연결</b>
        <p className="text-xs text-muted-foreground">
          슬랙 승인자(SLACK_APPROVER_USER_IDS) {setup.approvers ? `${setup.approvers}명 설정됨` : "설정 없음"}, 관리자 메일과 슬랙 id 연결(ADMIN_SLACK_USER_IDS){" "}
          {setup.links ? `${setup.links}개 설정됨` : "설정 없음"}. 값은 화면에 내지 않아요. 바꾸려면 배포 환경 변수를 고쳐요.
        </p>
      </section>
    </div>
  );
}
