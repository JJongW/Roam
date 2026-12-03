import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readTaxonomyDir } from "./taxonomy-dir";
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
  depth: 1,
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
    expect(r.counts.unselectable).toBe(2);
    expect(r.counts.byDepth).toEqual({ "1": 4, "2": 4, "3": 2 });
    expect(r.tags.find((t) => t.id === "f-style")).toMatchObject({ depth: 1, selectable: false });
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
              entry({ id: "orphan", parent_id: "nope", depth: 2 }),
              entry({ id: "deep", parent_id: "root", depth: 3 }),
              entry({ id: "cross", parent_id: "root", depth: 2, axis: "form", facet: "style" }),
              entry({ id: "root0", depth: 2 }),
              entry({ id: "zero", depth: 0 }),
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
    expect(all).toContain("deep: 깊이 3가 부모 깊이 1보다 하나 깊지 않아요");
    expect(all).toContain("root0: 부모가 없는데 깊이가 2예요(뿌리는 1)");
    expect(all).toContain("a.json 6번째(zero)");
    expect(all).toContain("cross: 부모(root)와 축이 달라요");
    expect(all).toContain("dep: 대체 태그 ghost가 파일에 없어요");
    expect(all).toContain("같은 id가 두 번 있어요: root");
    expect(all).toContain("facet: 무엇 축(what)엔 갈래가 없어야 해요");
    expect(all).toContain("a.json 10번째(bad)");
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

  it("selectable은 그대로 옮기고, 칸이 없으면 고를 수 있다고 본다", () => {
    const r = parseTaxonomyFiles([
      {
        path: "a.json",
        json: { version: "v1", entries: [entry({ id: "root", selectable: false }), entry({ id: "kid", parent_id: "root", depth: 2 })] },
      },
    ]);
    expect(r.errors).toEqual([]);
    expect(r.tags.map((t) => [t.id, t.selectable])).toEqual([
      ["root", false],
      ["kid", true],
    ]);
    expect(r.counts.unselectable).toBe(1);
  });
});

describe("taxonomy 폴더 읽기(#73 모양)", () => {
  it("what.json과 form/*.json만 읽고 manifest.json은 버전만, src/는 읽지 않는다", () => {
    const dir = mkdtempSync(join(tmpdir(), "taxonomy-"));
    try {
      const file = (tags: unknown[]) => JSON.stringify({ version: "0.1.0", entries: tags });
      writeFileSync(join(dir, "what.json"), file([entry({ id: "g:1" })]));
      mkdirSync(join(dir, "form"));
      writeFileSync(join(dir, "form", "color.json"), file([entry({ id: "roam:color:pastel", axis: "form", facet: "color" })]));
      writeFileSync(join(dir, "form", "._color.json"), "garbage");
      writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: "0.1.0", files: [{ path: "what.json" }] }));
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src", "ko-what.json"), JSON.stringify({ "g:1": "이름" }));
      const read = readTaxonomyDir(dir);
      expect(read.errors).toEqual([]);
      expect(read.manifestVersion).toBe("0.1.0");
      expect(read.files.map((f) => f.path.slice(dir.length + 1))).toEqual(["what.json", "form/color.json"]);
      const r = parseTaxonomyFiles(read.files, { version: read.manifestVersion ?? undefined });
      expect(r.errors).toEqual([]);
      expect(r.counts.total).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
