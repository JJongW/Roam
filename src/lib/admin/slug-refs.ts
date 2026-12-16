// 행사 slug를 손으로 적어 둔 곳(관람 안내 파일, 관리자 일정 상수)이 실제 행사 slug와 맞는지 보는 점검. 순수.
//
// 왜: 같은 행사를 두 slug로 적으면(2026-12-16 데이터 중복 감사 D1, 서울일러스트레이션페어V.22) 오류 없이 조용히 빠진다.
// `npm run visitor-info`는 운영 DB에 없는 slug를 건너뛰고, 관리자 일정은 slug로 상수를 찾아 미룸이 안 걸린다.
// 그래서 참조를 한데 모아 "아는 slug" 밖에 있는 것을 이름째 돌려준다.
import {
  CONTACT_DEFERRED,
  CONTACT_SKIPPED_SLUGS,
  FLOORPLAN_NOT_RELEASED,
  PUBLISHED_FLOORPLANS,
} from "@/lib/admin/fair-schedule";

export interface SlugRef {
  /** 어디에 적혀 있나(파일 경로나 상수 이름). */
  source: string;
  slug: string;
}

/** fair-schedule.ts 상수에 적힌 slug. */
export function fairScheduleSlugRefs(): SlugRef[] {
  return [
    ...[...CONTACT_SKIPPED_SLUGS].map((slug) => ({ source: "fair-schedule.ts CONTACT_SKIPPED_SLUGS", slug })),
    ...Object.keys(CONTACT_DEFERRED).map((slug) => ({ source: "fair-schedule.ts CONTACT_DEFERRED", slug })),
    ...Object.keys(FLOORPLAN_NOT_RELEASED).map((slug) => ({ source: "fair-schedule.ts FLOORPLAN_NOT_RELEASED", slug })),
    ...Object.keys(PUBLISHED_FLOORPLANS).map((slug) => ({ source: "fair-schedule.ts PUBLISHED_FLOORPLANS", slug })),
  ];
}

/**
 * data/visitor-info/<파일>.json 하나의 참조. 파일 이름과 안의 slug를 둘 다 본다
 * (`npm run visitor-info`는 둘이 다르면 멈춘다).
 */
export function visitorInfoSlugRefs(files: { file: string; slug: string }[]): SlugRef[] {
  return files.flatMap(({ file, slug }) => {
    const source = `data/visitor-info/${file}`;
    const fromName = file.replace(/\.json$/, "");
    return fromName === slug ? [{ source, slug }] : [{ source, slug }, { source: `${source}(파일 이름)`, slug: fromName }];
  });
}

/** 아는 slug에 없는 참조. 순서는 들어온 순서. */
export function unknownSlugRefs(refs: SlugRef[], known: Iterable<string>): SlugRef[] {
  const set = new Set(known);
  return refs.filter((r) => !set.has(r.slug));
}
