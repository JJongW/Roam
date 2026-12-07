import { describe, expect, it, vi } from "vitest";
import { allowedDocPath, countDocs, docFromName, listDocs, matchesDoc, previewOf, readDoc, sortDocs, TOKEN_ENV } from "./decisions";

describe("기획과 결정 문서 읽기", () => {
  it("허용한 폴더 바로 아래 .md만 연다", () => {
    expect(allowedDocPath("roam", "docs/decisions/2026-12-07_a.md")).toBe(true);
    expect(allowedDocPath("design", "docs/product/handoff.md")).toBe(true);
    expect(allowedDocPath("roam", "docs/product/handoff.md")).toBe(false);
    expect(allowedDocPath("design", "docs/decisions/assets/x.md")).toBe(false);
    expect(allowedDocPath("design", "docs/decisions/../../.env.md")).toBe(false);
    expect(allowedDocPath("ios", "docs/decisions/a.html")).toBe(false);
  });

  it("파일 이름에서 제목과 날짜, 인계 현황판은 따로", () => {
    expect(docFromName("roam", "decision", "docs/decisions/2026-12-07_관리자-개편-1단계.md")).toMatchObject({ title: "관리자 개편 1단계", date: "2026-12-07" });
    expect(docFromName("design", "product", "docs/product/handoff.md")).toMatchObject({ kind: "handoff", title: "인계 현황판", date: null });
    expect(docFromName("design", "product", "docs/product/admin-prd.md")).toMatchObject({ title: "admin prd", date: null });
  });

  it("거르기, 찾기, 날짜순", () => {
    const docs = sortDocs([
      docFromName("roam", "decision", "docs/decisions/2026-12-01_가.md"),
      docFromName("design", "decision", "docs/decisions/2026-12-05_나.md"),
      docFromName("design", "product", "docs/product/handoff.md"),
      docFromName("ios", "decision", "docs/decisions/2026-11-27_지도-돌리기.md"),
    ]);
    expect(docs.map((d) => d.title)).toEqual(["나", "가", "지도 돌리기", "인계 현황판"]);
    expect(countDocs(docs)).toMatchObject({ all: 4, design: 1, roam: 1, ios: 1, product: 0, handoff: 1 });
    expect(docs.filter((d) => matchesDoc(d, "all", "지도돌")).map((d) => d.repo)).toEqual(["ios"]);
  });

  it("미리보기는 첫 제목과 첫 문단", () => {
    const md = "# 관리자 개편\n\n_2026-12-07, 헤더 지시._\n\n## 결정\n\n- 하나";
    expect(previewOf(md)).toEqual({ heading: "관리자 개편", paragraph: "_2026-12-07, 헤더 지시._" });
    expect(previewOf("# 제목\n\n```\ncode\n```\n\n본문 한 줄\n둘째 줄\n\n다음")).toEqual({ heading: "제목", paragraph: "본문 한 줄 둘째 줄" });
  });

  it("비공개 레포는 토큰이 없으면 이유를 남기고 나머지는 읽는다. 토큰은 헤더에만 싣는다", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).authorization;
      if (url.includes("JJongW/Roam/")) return new Response(JSON.stringify([{ type: "file", path: "docs/decisions/2026-12-07_a.md" }, { type: "dir", path: "docs/decisions/assets" }]));
      return new Response("", { status: auth ? 200 : 404 });
    });
    const r = await listDocs({}, fetchImpl as unknown as typeof fetch);
    expect(r.docs.map((d) => d.path)).toEqual(["docs/decisions/2026-12-07_a.md"]);
    const failed = r.sources.filter((s) => !s.ok);
    expect(failed.map((s) => s.repo).sort()).toEqual(["design", "design", "ios"]);
    expect(failed[0].reason).toContain(TOKEN_ENV);
    expect(JSON.stringify(r)).not.toContain("secret");
    expect(await readDoc("roam", "src/app/page.tsx", { [TOKEN_ENV]: "secret" }, fetchImpl as unknown as typeof fetch)).toBeNull();
  });
});
