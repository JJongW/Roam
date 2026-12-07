import { Inbox } from "lucide-react";
import { AdminComingSoon } from "@/components/admin/admin-coming-soon";

export const metadata = { title: "VOC" };

export default function AdminVocPage() {
  return (
    <AdminComingSoon
      title="VOC"
      icon={Inbox}
      upcoming="앱 안 의견, 인스타 댓글과 DM, 현장 테스트와 설문, 앱스토어 리뷰, 메일을 한 받은함으로 모아요."
    />
  );
}
