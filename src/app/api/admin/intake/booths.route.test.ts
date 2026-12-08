// 2026-12-08 버그: 인입 적용이 분류를 이름으로 찾아 다른 박람회의 같은 이름 분류("기타" sw-etc)에 붙였다.
// 이제 slug로만 찾고, 없으면 파일의 slug로 새로 만든다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";
vi.mock("@/lib/api/http", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/http")>()),
  getUserId: async () => null,
}));

import { POST as intake } from "./route";

const post = (body: unknown) =>
  intake(new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

beforeEach(() => {
  (globalThis as unknown as { __roamStore?: unknown }).__roamStore = undefined;
});

describe("/api/admin/intake 부스 파일 분류", () => {
  it("다른 박람회에 같은 이름 분류가 있어도 파일 slug(cs-etc)로 새로 만들어 붙인다", async () => {
    const repo = await getRepository();
    const other = await repo.createCategory({ slug: "sw-etc", name: "기타" });
    await repo.createExhibition({
      slug: "cafeshow-test",
      name: "카페쇼 시험",
      venue: "코엑스",
      description: "",
      startDate: "2099-11-05",
      endDate: "2099-11-08",
      mapWidth: 1000,
      mapHeight: 1000,
      tips: {},
    } as Parameters<typeof repo.createExhibition>[0]);
    const file = {
      version: 1,
      exhibitionSlug: "cafeshow-test",
      booths: [
        { code: "A01", name: "카페 하나", hall: "A홀", category: "기타", categorySlug: "cs-etc", categoryColor: "#9CA3AF" },
        { code: "A02", name: "카페 둘", hall: "A홀", category: "기타", categorySlug: "cs-etc" },
      ],
    };

    const preview = (await (await post({ file })).json()).data;
    expect(preview.plan.newCategories).toEqual([{ slug: "cs-etc", name: "기타", color: "#9CA3AF" }]);

    const res = await post({ file, apply: true });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.applied.failures).toEqual([]);
    expect(data.applied.createdCategories).toBe(1);

    const cats = await repo.listCategories("");
    const mine = cats.find((c) => c.slug === "cs-etc")!;
    expect(mine).toMatchObject({ name: "기타", color: "#9CA3AF" });
    const id = (await repo.getExhibitionIdBySlug("cafeshow-test"))!;
    const booths = await repo.listBoothsFull(id);
    expect(booths.map((b) => b.categoryId)).toEqual([mine.id, mine.id]);
    expect(booths.some((b) => b.categoryId === other.id)).toBe(false);
  });
});
