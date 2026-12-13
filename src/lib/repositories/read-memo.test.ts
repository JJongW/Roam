// 한 회차 읽기 묶기(read-memo.ts). 점검비버가 10분마다 관리자 홈 칸을 세며 브랜드 그래프를 행사마다 다시 읽던 것
// (2026-12-13 Supabase egress 307%)을 다시 만들지 않는지 본다. 숫자는 감싸기 전과 같아야 한다.
import { describe, expect, it, vi } from "vitest";
import { withRunMemo } from "@/lib/repositories/read-memo";
import { loadAdminToday } from "@/lib/admin/today-load";
import { MockRepository } from "@/lib/mock/repository";
import type { Repository } from "@/lib/repositories/types";

const EARLY = "2026-01-01";

describe("withRunMemo", () => {
  it("고른 읽기는 같은 인자면 한 번만 부르고, 인자가 다르면 따로 부른다", async () => {
    const repo = new MockRepository() as unknown as Repository;
    const spy = vi.spyOn(repo, "listBoothsByExhibitionId");
    const memo = withRunMemo(repo);
    const [a, b] = await Promise.all([memo.listBoothsByExhibitionId("x"), memo.listBoothsByExhibitionId("x")]);
    await memo.listBoothsByExhibitionId("y");
    expect(a).toBe(b);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("고르지 않은 메서드는 그대로 지나간다", async () => {
    const repo = new MockRepository() as unknown as Repository;
    const spy = vi.spyOn(repo, "listExhibitions");
    const memo = withRunMemo(repo);
    await memo.listExhibitions({ limit: 5 });
    await memo.listExhibitions({ limit: 5 });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("실패한 읽기는 기억하지 않는다", async () => {
    const repo = new MockRepository() as unknown as Repository;
    const spy = vi
      .spyOn(repo, "loadExhibitorGraph")
      .mockRejectedValueOnce(new Error("끊김"))
      .mockResolvedValueOnce({ exhibitors: [], participants: [], boothParticipants: [], candidates: [] } as never);
    const memo = withRunMemo(repo);
    await expect(memo.loadExhibitorGraph()).rejects.toThrow("끊김");
    await expect(memo.loadExhibitorGraph()).resolves.toBeTruthy();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("두 번 감싸도 한 겹이다", () => {
    const repo = new MockRepository() as unknown as Repository;
    const once = withRunMemo(repo);
    expect(withRunMemo(once)).toBe(once);
  });

  it("관리자 홈 칸은 브랜드 그래프를 한 번만 읽고, 숫자는 감싸기 전과 같다", async () => {
    const plain = new MockRepository() as unknown as Repository;
    const { data: exhibitions } = await plain.listExhibitions({ limit: 50 });
    const input = { exhibitions, boothsByFair: new Map(), today: EARLY, floorplanSlugs: new Set<string>(), repoFiles: [] };

    // 감싸기 전 숫자(같은 mock 데이터).
    const before = await loadAdminToday(withRunMemo(new MockRepository() as unknown as Repository, []), input);

    const spy = vi.spyOn(plain, "loadExhibitorGraph");
    const after = await loadAdminToday(plain, input);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(after.items).toEqual(before.items);
  });
});
