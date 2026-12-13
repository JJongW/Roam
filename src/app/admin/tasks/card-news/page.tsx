import { redirect } from "next/navigation";

/**
 * 옛 할 일 > 카드뉴스. 2026-12-13 카드뉴스 뷰를 /admin/content 하나로 합쳤다(편마다 실제 장, 캡션, 확답과 허락 문, 승인).
 * 슬랙과 문서에 남은 링크가 살아 있게 여기로 오면 넘겨 준다.
 */
export default function AdminCardNewsRedirect(): never {
  redirect("/admin/content");
}
