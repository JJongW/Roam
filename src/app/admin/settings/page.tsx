import Link from "next/link";
import { adminEmailAllowlist } from "@/lib/env";
import { approverSetup, botTokens, buildPeople, maskEmail, permissionsOf, type Allow } from "@/lib/admin/settings";
import { SettingsNav } from "@/components/admin/settings/settings-nav";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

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
  const people = buildPeople(adminEmailAllowlist, process.env);
  const { p } = await searchParams;
  const selected = people.find((x) => x.key === p) ?? people[0] ?? null;
  const tokens = botTokens(process.env);
  const setup = approverSetup(process.env);

  return (
    <div data-admin-wide className="grid gap-5">
      <SettingsNav current="/admin/settings" />
      <div>
        <h1 className="text-2xl font-bold">관리자와 권한</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          지금 관리자 문은 ADMIN_EMAILS 메일 목록 하나라 역할이 없어요. 아래 권한은 지금 규칙으로 읽은 것이고, 여기서 바꾸지 않아요.
        </p>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-2xl border border-border bg-card" role="list" aria-label="사람">
          <div className="grid grid-cols-[1fr_6rem_6rem] gap-3 bg-secondary px-4 py-2 text-[11px] font-bold text-muted-foreground">
            <span>사람</span>
            <span>관리자</span>
            <span>승인자</span>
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
              <span className={cn("text-xs", !x.approver && "text-muted-foreground")}>{x.approver ? "승인자" : "아님"}</span>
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

        {selected ? (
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
