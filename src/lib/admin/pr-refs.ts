// PR 칸 글 → PR 번호(개발 진행 Plan 표와 로드맵 표가 같이 쓴다). 순수, 브라우저에서도 쓴다.
import type { DocRepo } from "@/lib/admin/decisions";

export interface PrRef {
  repo: DocRepo;
  number: number;
}

/** "#290, iOS #258(dev)" → Roam #290, Roam-ios #258. 레포 이름이 없으면 Roam. */
export function parsePrRefs(text: string): PrRef[] {
  const out: PrRef[] = [];
  for (const m of text.matchAll(/(?:\b(Roam-ios|iOS|ios|Roam-design|design|Roam)\s*)?#(\d+)/g)) {
    const name = (m[1] ?? "roam").toLowerCase();
    const repo: DocRepo = name.includes("ios") ? "ios" : name.includes("design") ? "design" : "roam";
    const number = Number(m[2]);
    if (!out.some((r) => r.repo === repo && r.number === number)) out.push({ repo, number });
  }
  return out;
}
