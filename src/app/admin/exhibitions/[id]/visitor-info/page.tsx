import Link from "next/link";
import { notFound } from "next/navigation";
import { listExhibitionsCached } from "@/lib/repositories/cached";
import { adminPageGate } from "@/components/admin/admin-page-gate";
import { VisitorInfoEditor } from "@/components/admin/visitor-info-editor";

export const metadata = { title: "관람 안내" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

/**
 * 관람 안내(운영 시간, 입장료) 넣고 고치기(0102, 2026-12-10 Ted). 운영 시간은 하루 한 줄 글 한 칸,
 * 입장료 한 칸, 출처 주소 한 칸. 저장 전에 아래 미리보기로 날짜마다 어떻게 읽혔는지 본다.
 */
export default async function VisitorInfoPage({ params }: Props) {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const { id } = await params;
  const { data } = await listExhibitionsCached("admin");
  const ex = data.find((e) => e.id === decodeURIComponent(id));
  if (!ex) notFound();
  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <Link href="/admin/exhibitions" className="text-sm text-muted-foreground hover:underline">
          행사 관리
        </Link>
        <h1 className="text-2xl font-extrabold">{ex.name} 관람 안내</h1>
        <p className="text-sm text-muted-foreground">
          {ex.venue}, {ex.startDate}부터 {ex.endDate}까지. 공식 안내에서 확인한 것만 적어요. 비워 둔 날은 로미가 모른다고 답해요.
        </p>
      </header>
      <VisitorInfoEditor
        exhibition={{ id: ex.id, startDate: ex.startDate, endDate: ex.endDate }}
        initial={ex.visitorInfo}
      />
    </div>
  );
}
