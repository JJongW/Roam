import { FileText } from "lucide-react";
import { AdminComingSoon } from "@/components/admin/admin-coming-soon";

export const metadata = { title: "기획과 결정" };

export default function AdminDecisionsPage() {
  return (
    <AdminComingSoon
      title="기획과 결정"
      icon={FileText}
      upcoming="PRD, 결정 문서, 비교 시안을 여기서 봐요. 원본은 Roam-design 레포에 있어요."
    />
  );
}
