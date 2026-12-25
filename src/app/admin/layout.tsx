import { Suspense } from "react";
import { AdminSidebar, AdminTopNav, type AdminNavCounts } from "@/components/admin/admin-nav";
import { AdminFairBar } from "@/components/admin/admin-fair-bar";
import { getRepository } from "@/lib/repositories";
import { getAdminFairScope } from "@/lib/admin/fair-scope";
import { AdminUnlock } from "@/components/admin/admin-unlock";
import { getAdminActor, isAdminAuthed } from "@/lib/api/http";
import { adminEmailGateActive } from "@/lib/env";
import { getAdminAccess } from "@/lib/admin/access-server";
import { accessNotices, deniedMessage } from "@/lib/admin/access";
import { AdminAccessNotice, AdminBlocked } from "@/components/admin/admin-blocked";

export const metadata = { title: "Admin" };

// 관리자 화면은 늘 요청마다 그린다. 예전엔 루트 레이아웃의 언어 판정(쿠키)이 모든 화면을 그렇게 만들었는데, 그걸 걷어내며
// (2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md) 관리자 게이트가 쿠키를 안 읽는 로컬 개발 모드에서
// 화면이 빌드 때 굳을 수 있어 분명히 적는다.
export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // 게이트: Google 로그인 + ADMIN_EMAILS. 운영에서 목록이 비면 닫힌다(isAdminAuthed).
  if (!(await isAdminAuthed())) {
    return <AdminUnlock useGoogle={adminEmailGateActive} />;
  }

  // 역할 표(0089)로 본 "읽기와 보고". 꺼져 있으면 메뉴와 화면 데이터를 읽지 않고 이 한 장만 그린다(인터뷰 13).
  // 더 좁은 화면(승인자만)은 그 페이지가 checkAdminAccess로 다시 묻는다.
  const access = await getAdminAccess();
  if (!access.perms.read) {
    return (
      <main id="main" className="mx-auto w-full max-w-xl px-[var(--spacing-global-gutter)] py-16">
        <AdminBlocked message={deniedMessage("read")} />
      </main>
    );
  }
  const notices = accessNotices(access);

  const [counts, scope, actor] = await Promise.all([navCounts(), getAdminFairScope(), getAdminActor()]);
  // 내 자리는 이메일만 보인다. 이메일이 아니면(로그인 사용자 id) 보이지 않는다.
  const me = actor && actor.includes("@") ? actor : null;
  // unpublished: 0101 이후 안 올린 행사만 true. 칸이 없으면(undefined, 0101 적용 전) 표시하지 않는다.
  const fairs = scope.exhibitions.map((e) => ({
    id: e.id,
    slug: e.slug,
    name: e.name,
    startDate: e.startDate,
    endDate: e.endDate,
    unpublished: e.publishedAt === null,
  }));
  return (
    <div className="flex min-h-dvh">
      <AdminSidebar counts={counts} me={me} />
      <div className="flex min-w-0 flex-1 flex-col">
        <AdminTopNav counts={counts} />
        {notices.map((n) => (
          <AdminAccessNotice key={n} text={n} />
        ))}
        {/* 위쪽 행사 고르기(2026-12-07 Ted, 메뉴 B). 고른 값은 쿠키 하나라 어느 화면에서나 같은 행사가 이어진다. */}
        <div className="border-b border-border px-[var(--spacing-global-gutter)] py-3 md:px-8">
          <Suspense>
            <AdminFairBar fairs={fairs} selectedId={scope.exhibition?.id} />
          </Suspense>
        </div>
        <main
          id="main"
          className="mx-auto w-full max-w-5xl flex-1 px-[var(--spacing-global-gutter)] py-6 md:px-8 has-[[data-admin-wide]]:max-w-6xl"
        >
          {/* 넓게 쓰는 화면은 맨 바깥에 data-admin-wide를 단다(홈, 전체 개요). 나머지 화면 폭은 그대로다. */}
          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * 메뉴 옆 숫자. 실제로 세는 것만 단다(태그 검토 남은 곳, 연결 확인 대기). 둘 다 줄을 읽지 않는 count라
 * 모든 관리자 화면에서 불러도 가볍다. 저장소를 못 열거나 못 세면(0083 적용 전 등) 그 숫자만 빼고 메뉴는
 * 그대로 그린다. 어드민 전체가 멈추면 안 된다.
 */
async function navCounts(): Promise<AdminNavCounts> {
  try {
    const repo = await getRepository();
    const [tagReview, links] = await Promise.all([
      repo.countBrandsWithPendingTags().catch((e) => {
        console.error("[admin] 태그 검토 남은 곳 세기 실패:", e);
        return undefined;
      }),
      repo.countExhibitorLinkCandidates("pending").catch((e) => {
        console.error("[admin] 연결 확인 대기 세기 실패:", e);
        return undefined;
      }),
    ]);
    return { "/admin/tags/review": tagReview, "/admin/brands/links": links };
  } catch (e) {
    console.error("[admin] 메뉴 숫자 세기 실패:", e);
    return {};
  }
}
