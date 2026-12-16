import { describe, expect, it } from "vitest";
import { adminEditsFrom, brandEntityId, brandFieldDiffs, episodeFieldDiffs, loadCardNewsAdminEdits } from "./admin-edits";
import type { CardNewsEpisode, CardNewsEpisodeBrand, ChangeRecord } from "@/lib/types";

const ep = { id: "e1", exhibitionId: "x", status: "scheduled", plannedAt: "2026-12-14T06:00:00.000Z", postedAt: null, permalink: null } as unknown as CardNewsEpisode;
const row = { episodeId: "e1", participantId: "p1", confirm: "sent", slideNo: 2 } as unknown as CardNewsEpisodeBrand;

describe("관리자에서 고친 칸", () => {
  it("source=admin 기록만 칸 이름으로 모은다", () => {
    const edits = adminEditsFrom([
      { entity: "card_news_episode", entityId: "e1", source: "admin", fieldDiffs: { status: { before: "a", after: "b" } } },
      { entity: "card_news_episode", entityId: "e1", source: "admin", fieldDiffs: { postedAt: { before: null, after: "t" }, permalink: { before: null, after: "u" } } },
      { entity: "card_news_episode", entityId: "e2", source: "intake", fieldDiffs: { status: { before: "a", after: "b" } } },
      { entity: "card_news_episode_brand", entityId: brandEntityId("e1", "p1"), source: "admin", fieldDiffs: { confirm: { before: "sent", after: "confirmed" } } },
      { entity: "booth", entityId: "e1", source: "admin", fieldDiffs: { name: { before: "a", after: "b" } } },
    ]);
    expect([...edits.episodes.get("e1")!]).toEqual(["status", "postedAt", "permalink"]);
    expect(edits.episodes.has("e2")).toBe(false);
    expect([...edits.brands.get("e1:p1")!]).toEqual(["confirm"]);
  });

  it("바뀐 칸만 기록한다. 같은 순간의 시각은 같다", () => {
    expect(episodeFieldDiffs(ep, { status: "scheduled", plannedAt: "2026-12-14T15:00:00+09:00" })).toEqual({});
    expect(episodeFieldDiffs(ep, { status: "held", postedAt: undefined })).toEqual({ status: { before: "scheduled", after: "held" } });
    expect(brandFieldDiffs(row, { confirm: "confirmed" })).toEqual({ confirm: { before: "sent", after: "confirmed" } });
    expect(brandFieldDiffs(row, { confirm: "sent" })).toEqual({});
  });

  it("박람회 id로 두 entity를 읽는다. 읽기 실패는 던진다(빈 기록으로 위장하지 않는다)", async () => {
    const asked: unknown[] = [];
    const rec = (entity: string, entityId: string): ChangeRecord => ({ id: "c", entity, entityId, source: "admin", fieldDiffs: { confirm: { before: 1, after: 2 } }, createdAt: "t" });
    const repo = {
      listChanges: async (o: { entity?: string; scopeId?: string }) => {
        asked.push(o);
        return [rec(o.entity!, o.entity === "card_news_episode" ? "e1" : "e1:p1")];
      },
    };
    const edits = await loadCardNewsAdminEdits(repo, "x");
    expect(asked).toEqual([
      { entity: "card_news_episode", scopeId: "x", limit: 1000 },
      { entity: "card_news_episode_brand", scopeId: "x", limit: 1000 },
    ]);
    expect(edits.brands.has("e1:p1")).toBe(true);
    await expect(loadCardNewsAdminEdits({ listChanges: async () => Promise.reject(new Error("no table")) }, "x")).rejects.toThrow("no table");
  });
});
