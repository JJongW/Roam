import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fairScheduleSlugRefs, unknownSlugRefs, visitorInfoSlugRefs } from "@/lib/admin/slug-refs";

describe("unknownSlugRefs", () => {
  it("아는 slug 밖의 참조만 어디에 적혔는지와 함께 돌려준다", () => {
    const refs = [
      { source: "a", slug: "seoul-illustration-fair-v22" },
      { source: "b", slug: "sif-2026-winter" },
    ];
    expect(unknownSlugRefs(refs, ["seoul-illustration-fair-v22"])).toEqual([{ source: "b", slug: "sif-2026-winter" }]);
  });

  it("관람 안내 파일은 파일 이름과 안의 slug가 다르면 둘 다 참조로 센다", () => {
    expect(visitorInfoSlugRefs([{ file: "old.json", slug: "new" }])).toEqual([
      { source: "data/visitor-info/old.json", slug: "new" },
      { source: "data/visitor-info/old.json(파일 이름)", slug: "old" },
    ]);
    expect(visitorInfoSlugRefs([{ file: "same.json", slug: "same" }])).toHaveLength(1);
  });
});

// 레포 파일만으로 보는 점검. 운영 DB와의 대조는 `npm run fair:audit`가 한다.
// 행사 행 파일(data/exhibitions) 없이 관리자 화면으로만 운영 DB에 만든 행사. 2026-12-16 fair:audit 운영 slug 목록으로 확인했다.
// 여기에 넣기 전에 fair:audit의 "운영 행사 slug" 줄에 그 slug가 있는지 본다. 같은 행사의 다른 slug를 넣어 점검을 비켜 가지 않는다.
const DB_ONLY_SLUGS = [
  "housing-brand-fair-2027",
  "k-handmade-2026",
  "k-illustration-fair-seoul-2027",
  "momsholic-baby-2027-01",
  "seoul-living-design-fair-2027",
];

const read = (dir: string) =>
  readdirSync(join(process.cwd(), dir))
    .filter((f) => f.endsWith(".json") && !f.startsWith("_"))
    .map((file) => ({ file, slug: (JSON.parse(readFileSync(join(process.cwd(), dir, file), "utf8")) as { slug: string }).slug }));

describe("레포에 적힌 행사 slug", () => {
  const exhibitionFiles = read("data/exhibitions");
  const fileSlugs = exhibitionFiles.map((e) => e.slug);

  it("행사 행 파일은 파일 이름과 slug가 같다", () => {
    expect(exhibitionFiles.filter((e) => `${e.slug}.json` !== e.file)).toEqual([]);
  });

  it("관람 안내 파일과 관리자 일정 상수의 slug가 모두 data/exhibitions(또는 확인한 운영 전용 행사)에 있다", () => {
    const refs = [...visitorInfoSlugRefs(read("data/visitor-info")), ...fairScheduleSlugRefs()];
    expect(unknownSlugRefs(refs, [...fileSlugs, ...DB_ONLY_SLUGS])).toEqual([]);
  });

  it("운영 전용 목록은 행사 행 파일과 겹치지 않는다(파일이 생기면 목록에서 뺀다)", () => {
    expect(DB_ONLY_SLUGS.filter((s) => fileSlugs.includes(s))).toEqual([]);
  });
});
