import { MessagesSquare } from "lucide-react";
import { AdminComingSoon } from "@/components/admin/admin-coming-soon";

export const metadata = { title: "슬랙 모아 보기" };

export default function AdminSlackPage() {
  return (
    <AdminComingSoon
      title="슬랙 모아 보기"
      icon={MessagesSquare}
      upcoming="슬랙 스레드를 여기서 모아 봐요. 원본은 슬랙에 그대로 있어요."
    />
  );
}
