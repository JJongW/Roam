import { AdminSidebar, AdminTopNav, type AdminNavCounts } from "@/components/admin/admin-nav";
import { getRepository } from "@/lib/repositories";
import { AdminUnlock } from "@/components/admin/admin-unlock";
import { isAdminAuthed } from "@/lib/api/http";
import { adminEmailGateActive } from "@/lib/env";

export const metadata = { title: "Admin" };

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // 게이트: Google 로그인 + ADMIN_EMAILS. 운영에서 목록이 비면 닫힌다(isAdminAuthed).
  if (!(await isAdminAuthed())) {
    return <AdminUnlock useGoogle={adminEmailGateActive} />;
  }

  const counts = await navCounts();
  return (
    <div className="flex min-h-dvh">
      <AdminSidebar counts={counts} />
      <div className="flex min-w-0 flex-1 flex-col">
        <AdminTopNav counts={counts} />
        <main
          id="main"
          className="mx-auto w-full max-w-5xl flex-1 px-[var(--spacing-global-gutter)] py-6 md:px-8 has-[[data-admin-wide]]:max-w-6xl"
        >
          {/* 넓게 쓰는 화면은 맨 바깥에 data-admin-wide를 단다(지금은 홈뿐). 나머지 화면 폭은 그대로다. */}
          {/* 박람회 선택기는 여기 두지 않는다. 박람회 하나를 보는 화면만
              AdminFairHeader로 제목 옆에 그린다(src/lib/admin/fair-scope.ts). */}
          {children}
        </main>
      </div>
    </div>
  );
}

/** 메뉴 옆 숫자. 못 세면(0083 적용 전 등) 숫자만 빼고 메뉴는 그대로 그린다 — 어드민 전체가 멈추면 안 된다. */
async function navCounts(): Promise<AdminNavCounts> {
  try {
    const tagReview = await (await getRepository()).countBrandsWithPendingTags();
    return { "/admin/tags/review": tagReview };
  } catch (e) {
    console.error("[admin] 태그 검토 남은 곳 세기 실패:", e);
    return {};
  }
}
