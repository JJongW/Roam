import { describe, expect, it } from "vitest";
import { parseTaxonomyFiles } from "./taxonomy-file";
import { fixtureTaxonomy } from "./__fixtures__/mock-seed";

const entry = (o: Record<string, unknown>) => ({
  axis: "what",
  facet: null,
  parent_id: null,
  name_ko: "이름",
  name_en: null,
  synonyms_ko: [],
  source: "roam",
  source_id: null,
  depth: 0,
  deprecated_by: null,
  ...o,
});

describe("taxonomy 파일 읽기", () => {
  it("작은 고정 파일을 깊이 순으로 읽고 수를 센다", () => {
    const r = fixtureTaxonomy();
    expect(r.errors).toEqual([]);
    expect(r.version).toBe("2026-12-02-test");
    expect(r.counts.total).toBe(10);
    expect(r.counts.byAxis).toEqual({ what: 5, form: 5 });
    expect(r.counts.deprecated).toBe(1);
    // 부모가 먼저 온다(parent_id FK).
    const order = r.tags.map((t) => t.id);
    expect(order.indexOf("g-stationery")).toBeLessThan(order.indexOf("g-paper"));
    expect(order.indexOf("g-paper")).toBeLessThan(order.indexOf("g-memopad"));
    const memo = r.tags.find((t) => t.id === "g-memopad")!;
    expect(memo).toMatchObject({ parentId: "g-paper", synonymsKo: ["떡메", "메모패드"], source: "roam", version: "2026-12-02-test" });
  });

  it("배열 파일도 받고, 버전이 없으면 --version을 요구한다", () => {
    const files = [{ path: "a.json", json: [entry({ id: "x" })] }];
    expect(parseTaxonomyFiles(files).errors.join()).toContain("버전이 없어요");
    expect(parseTaxonomyFiles(files, { version: "v1" }).errors).toEqual([]);
  });

  it("구조 오류를 잡는다: 없는 부모, 깊이, 축, 대체 태그, 같은 id, 무엇 축 갈래", () => {
    const r = parseTaxonomyFiles(
      [
        {
          path: "a.json",
          json: {
            version: "v1",
            tags: [
              entry({ id: "root" }),
              entry({ id: "orphan", parent_id: "nope", depth: 1 }),
              entry({ id: "deep", parent_id: "root", depth: 2 }),
              entry({ id: "cross", parent_id: "root", depth: 1, axis: "form", facet: "style" }),
              entry({ id: "dep", deprecated_by: "ghost" }),
              entry({ id: "root" }),
              entry({ id: "facet", facet: "color" }),
              { id: "bad", axis: "what" },
            ],
          },
        },
      ],
    );
    const all = r.errors.join("\n");
    expect(all).toContain("orphan: 부모 nope가 파일에 없어요");
    expect(all).toContain("deep: 깊이 2가 부모 깊이 0보다 하나 깊지 않아요");
    expect(all).toContain("cross: 부모(root)와 축이 달라요");
    expect(all).toContain("dep: 대체 태그 ghost가 파일에 없어요");
    expect(all).toContain("같은 id가 두 번 있어요: root");
    expect(all).toContain("facet: 무엇 축(what)엔 갈래가 없어야 해요");
    expect(all).toContain("a.json 8번째(bad)");
  });

  it("\"전시\"나 가운뎃점이 든 이름과 한글 이름 없는 태그는 경고만 한다", () => {
    const r = parseTaxonomyFiles([
      { path: "a.json", json: { version: "v1", tags: [entry({ id: "a", name_ko: "전시용 진열대" }), entry({ id: "b", name_ko: null, name_en: "x", synonyms_ko: ["가·나"] })] } },
    ]);
    expect(r.errors).toEqual([]);
    expect(r.warnings.join("\n")).toContain('a: "전시용 진열대"');
    expect(r.warnings.join("\n")).toContain('b: "가·나"');
    expect(r.warnings.join("\n")).toContain("한글 이름이 없는 태그 1개");
  });
});
