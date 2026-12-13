import { BrandHeartList } from "@/components/me/brand-heart-list";
import { label } from "@/lib/copy/v1";

export const metadata = { title: label.heartedBrands };

/** UI 14-10 하트 남긴 브랜드. 로그인한 분은 계정 목록, 로그인 전에는 이 브라우저의 하트(12-13). */
export default function BrandsPage() {
  return <BrandHeartList />;
}
