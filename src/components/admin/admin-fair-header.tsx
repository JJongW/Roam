import type { Exhibition } from "@/lib/types";

/**
 * 박람회 하나를 보는 관리자 화면의 머리 줄. 제목 아래에 지금 어느 박람회 기준인지 적는다.
 * 행사 고르기는 2026-12-07부터 레이아웃 위쪽 한 곳(AdminFairBar)에 있다(메뉴 B). 전체 화면은 이걸 쓰지 않는다.
 * `exhibitions`는 예전 호출부와 맞추려고 받기만 한다.
 */
export function AdminFairHeader({
  title,
  exhibition,
  description,
  children,
}: {
  title: string;
  exhibitions?: Exhibition[];
  exhibition: Exhibition | undefined;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1 className="text-2xl font-extrabold">{title}</h1>
        <p className="text-sm text-muted-foreground">
          {exhibition ? (
            <>
              <span className="font-semibold text-foreground">{exhibition.name}</span> 기준이에요
            </>
          ) : (
            "고른 행사가 없어요"
          )}
        </p>
        {children}
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
    </header>
  );
}
