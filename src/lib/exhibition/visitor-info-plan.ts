// 데이터 파일(data/visitor-info/<slug>.json) → 운영 DB 계획. 순수(스크립트와 테스트가 같이 쓴다).
//
// 규칙:
// - 못 찾은 파일(found false)은 아무것도 바꾸지 않는다. 이미 저장된 관람 안내를 지우지 않는다.
// - 행사가 운영 DB에 없으면 건너뛴다.
// - 운영 시간 날짜가 행사 기간 밖이면 멈춘다(행사 날짜가 바뀌었거나 다른 회차 안내를 옮겨 적었다).
// - 같은 내용이면(확인한 날만 다르면) 건너뛴다.
import type { Exhibition } from "@/lib/types";
import {
  normalizeVisitorInfo,
  sameVisitorInfo,
  missingDates,
  type ExhibitionVisitorInfo,
  type VisitorInfoFile,
} from "./visitor-info";

export type VisitorInfoPlanRow =
  | { slug: string; action: "write"; exhibitionId: string; before: ExhibitionVisitorInfo | null; after: ExhibitionVisitorInfo; missing: string[] }
  | { slug: string; action: "same"; exhibitionId: string; missing: string[] }
  | { slug: string; action: "skip"; reason: string };

export function planVisitorInfo(
  files: VisitorInfoFile[],
  exhibitions: Pick<Exhibition, "id" | "slug" | "startDate" | "endDate" | "visitorInfo">[],
): VisitorInfoPlanRow[] {
  const bySlug = new Map(exhibitions.map((e) => [e.slug, e]));
  return files.map((f): VisitorInfoPlanRow => {
    const ex = bySlug.get(f.slug);
    if (!ex) return { slug: f.slug, action: "skip", reason: "운영 DB에 이 행사가 없어요" };
    if (!f.found || !f.visitorInfo) return { slug: f.slug, action: "skip", reason: `못 찾음: ${f.reasonIfNotFound ?? "이유 없음"}` };
    const after = normalizeVisitorInfo(f.visitorInfo);
    if (!after) return { slug: f.slug, action: "skip", reason: "파일에 적힌 내용이 없어요" };
    const outside = after.days.filter((d) => d.date < ex.startDate || d.date > ex.endDate).map((d) => d.date);
    if (outside.length)
      return { slug: f.slug, action: "skip", reason: `행사 기간(${ex.startDate}~${ex.endDate}) 밖 날짜: ${outside.join(", ")}` };
    const missing = missingDates(after, ex.startDate, ex.endDate);
    const before = ex.visitorInfo ?? null;
    if (sameVisitorInfo(before, after)) return { slug: f.slug, action: "same", exhibitionId: ex.id, missing };
    return { slug: f.slug, action: "write", exhibitionId: ex.id, before, after, missing };
  });
}
