import { Receipt } from "lucide-react";
import { AdminComingSoon } from "@/components/admin/admin-coming-soon";

export const metadata = { title: "수익과 B2B" };

export default function AdminRevenuePage() {
  return (
    <AdminComingSoon title="수익과 B2B" icon={Receipt} upcoming="주최사와 브랜드를 대상으로 한 영업이 여기에 들어와요." />
  );
}
