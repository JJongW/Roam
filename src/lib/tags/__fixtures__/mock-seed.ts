// 테스트용: mock 저장소에 작은 태그 데이터베이스와 브랜드 둘, 자동 태그를 넣는다.
import formJson from "./taxonomy/form.json";
import whatJson from "./taxonomy/what.json";
import { parseTaxonomyFiles } from "@/lib/tags/taxonomy-file";
import type { Repository } from "@/lib/repositories/types";
import type { ExhibitorGraph } from "@/lib/types";

export const EXHIBITION_ID = "exh-tags";
export const BRAND_A = "ex-a";
export const BRAND_B = "ex-b";
export const PHOTO_A1 = "https://cdn.example/a1.jpg";

export function fixtureTaxonomy() {
  return parseTaxonomyFiles([
    { path: "what.json", json: whatJson },
    { path: "form.json", json: formJson },
  ]);
}

export async function seedTagFixture(repo: Repository) {
  await repo.getTaxonomyTags([]); // mock store를 만든다(처음 읽을 때 생긴다).
  const store = (globalThis as unknown as { __roamStore?: { exhibitorGraph: ExhibitorGraph } }).__roamStore;
  if (!store) throw new Error("mock store가 없어요");
  store.exhibitorGraph.exhibitors.push({ id: BRAND_A, canonicalName: "모퉁이 문구" }, { id: BRAND_B, canonicalName: "빈티지 상점" });
  store.exhibitorGraph.participants.push(
    { id: "pt-a", exhibitorId: BRAND_A, exhibitionId: EXHIBITION_ID, displayName: "모퉁이 문구" },
    { id: "pt-b", exhibitorId: BRAND_B, exhibitionId: EXHIBITION_ID, displayName: "빈티지 상점" },
  );
  await repo.upsertTaxonomyTags(fixtureTaxonomy().tags);
  await repo.saveAutoTags({
    taxonomyVersion: "2026-12-02-test",
    brandTags: [
      { exhibitorId: BRAND_A, tagId: "g-memopad", confidence: 0.92, evidence: [{ kind: "quote", text: "떡메모지" }] },
      { exhibitorId: BRAND_A, tagId: "f-mood-cozy", confidence: 0.55, evidence: [{ kind: "photo", assetId: PHOTO_A1 }] },
      { exhibitorId: BRAND_B, tagId: "f-style-retro", confidence: 0.95, evidence: [{ kind: "quote", text: "옛날 느낌" }] },
    ],
    assetTags: [{ exhibitorId: BRAND_A, assetId: PHOTO_A1, tagId: "f-mat-paper", confidence: 0.8, evidence: [] }],
    candidates: [{ label: "모서리 북마크", exhibitorId: BRAND_A, confidence: 0.66, evidence: [{ kind: "quote", text: "모서리 북마크" }] }],
  });
}
