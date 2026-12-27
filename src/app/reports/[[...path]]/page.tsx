import { redirect } from "next/navigation";

/**
 * 슬랙 글에 다는 짧은 리포트 주소 /reports/<봇>/<날짜>(2026-12-22 Ted 결정). 화면은 관리자 안(/admin/reports)에 있다.
 * 관리자 문(ADMIN_EMAILS)과 로그인 뒤 돌아오기가 /admin 아래에서만 돌아서 거기로 보낸다. 여기서는 아무것도 읽지 않는다.
 * proxy.ts가 /reports를 방문객 로그인 문에서 뺀다(관리자 문이 따로 막는다).
 */
type Props = { params: Promise<{ path?: string[] }> };

export default async function ReportsRedirect({ params }: Props) {
  const { path = [] } = await params;
  const rest = path.map(encodeURIComponent).join("/");
  redirect(rest ? `/admin/reports/${rest}` : "/admin/reports");
}
