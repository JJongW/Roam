// 관리자 홈(2026-12-07)의 데이터 연결. 숫자가 각 화면이 부르는 함수와 같고, 못 읽은 칸은 0이 아니라 기록 없음인지 본다.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { intakeLines, loadAdminHome } from "@/lib/admin/home-load";
import { loadContactBoard } from "@/lib/brands/board-load";
import { MockRepository } from "@/lib/mock/repository";

const TODAY = "2026-01-01";

describe("loadAdminHome", () => {
  it("연락 숫자는 연락 보드와 같고, 카드뉴스 표를 못 읽으면 D-14는 기록 없음", async () => {
    const base = new MockRepository();
    const repo = Object.assign(Object.create(base), {
      listCardNewsEpisodes: async () => {
        throw new Error('relation "card_news_episode" does not exist');
      },
    }) as MockRepository;
    const { data: exhibitions } = await repo.listExhibitions({ limit: 100 });
    const home = await loadAdminHome(repo, { exhibitions, today: TODAY, floorplanSlugs: new Set() });

    expect(home.cardNewsError).toMatch(/card_news_episode/);
    expect(home.fairs.length).toBeGreaterThan(0);
    for (const card of home.fairs) {
      const ex = exhibitions.find((e) => e.id === card.id)!;
      const { rows } = await loadContactBoard(repo, ex, TODAY);
      const contact = card.stages.find((s) => s.key === "contact")!;
      if (rows.length > 0 && contact.state === "progress") {
        expect(contact.detail).toContain(`/${rows.length}`);
      }
      expect(card.stages.find((s) => s.key === "cardNews")!.state).toBe("unknown");
      // mock에는 앱 이벤트가 없으니 지도 연 사람은 지어내지 않고 비운다.
      expect(card.mapOpen).toBeNull();
    }
    // 승인 대기는 지금 있는 대기 화면만.
    expect(home.approvals.map((a) => a.href).sort()).toEqual(
      ["/admin/articles", "/admin/brands/links", "/admin/enrichment", "/admin/intake", "/admin/tags/review", "/admin/verify"].sort(),
    );
  });

  it("올린 시각이 있는 편은 편 상태가 앞 단계여도 올린 편으로 센다(콘텐츠 화면과 같은 isPostedEpisode)", async () => {
    const base = new MockRepository();
    const { data: exhibitions } = await base.listExhibitions({ limit: 100 });
    const fair = exhibitions.find((e) => (e.endDate || e.startDate).slice(0, 10) >= TODAY)!;
    const ep = (no: number, status: string, postedAt: string | null) => ({ id: `e${no}`, exhibitionId: fair.id, no, status, postedAt, brands: [] });
    const repo = Object.assign(Object.create(base), {
      listCardNewsEpisodes: async () => [ep(1, "posted", "2025-12-20T09:00:00Z"), ep(2, "brand_review", "2025-12-21T09:00:00Z"), ep(3, "planning", null)],
    }) as MockRepository;
    const home = await loadAdminHome(repo, { exhibitions, today: TODAY, floorplanSlugs: new Set() });
    const stage = home.fairs.find((f) => f.id === fair.id)!.stages.find((s) => s.key === "cardNews")!;
    expect(stage).toMatchObject({ state: "progress", detail: "3편 중 2편 올림", href: "/admin/content" });
  });

  it("인입 대기 줄은 slug가 아니라 행사 이름으로, 행사마다 한 줄. DB에 없는 행사는 인입 파일 이름 그대로", () => {
    expect(
      intakeLines(["hometabledeco-2026: 행사 행", "hometabledeco-2026: 브랜드", "2026 새 페어: 브랜드"], [
        { slug: "hometabledeco-2026", name: "2026 홈테이블데코페어" },
      ]),
    ).toEqual(["2026 홈테이블데코페어: 행사 행, 브랜드", "2026 새 페어: 브랜드"]);
  });
});

