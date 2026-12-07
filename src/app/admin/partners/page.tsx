import { Handshake } from "lucide-react";
import { AdminComingSoon } from "@/components/admin/admin-coming-soon";

export const metadata = { title: "브랜드 파트너" };

export default function AdminPartnersPage() {
  return (
    <AdminComingSoon
      title="브랜드 파트너"
      icon={Handshake}
      upcoming="허락한 브랜드, 받은 사진과 글, 다음 행사에 다시 연락할 곳이 여기에 들어와요."
    />
  );
}
