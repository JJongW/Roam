import { describe, expect, it } from "vitest";
import { boardGaps, confirmGapLine, confirmGaps, notifySummary, notifyView, viaOfChannel } from "./board-link";
import type { CardNewsEpisodeBrand } from "@/lib/types";

const brand = (participantId: string, o: Partial<CardNewsEpisodeBrand> = {}): CardNewsEpisodeBrand => ({
  episodeId: "e",
  participantId,
  name: participantId,
  slideNo: null,
  confirm: "confirmed",
  note: null,
  updatedAt: "",
  ...o,
});

describe("확답과 보드 어긋남", () => {
  it("게시 전 공유, 사진(어느 쪽이든), 글, 계정 표기 가운데 빠진 것", () => {
    expect(boardGaps({ allowedUse: ["account-photo", "text", "tag"], checklist: { "preview-shared": "x" } })).toEqual([]);
    expect(boardGaps({ allowedUse: ["text"], checklist: {} })).toEqual(["게시 전 공유", "사진", "계정 표기"]);
    expect(boardGaps(undefined)).toEqual(["연락 보드 기록 없음"]);
  });

  it("확답 칩만 보고, 보드를 못 읽었으면 판단하지 않는다", () => {
    const ep = { brands: [brand("a", { name: "신광섭 도자기" }), brand("b", { confirm: "sent" })] };
    const gaps = confirmGaps(ep, new Map([["a", { allowedUse: ["text", "tag"], checklist: { "preview-shared": "x" } }]]));
    expect(gaps).toEqual([{ participantId: "a", name: "신광섭 도자기", gaps: ["사진"] }]);
    expect(confirmGapLine(gaps)).toBe("확답과 연락 보드가 달라요. 신광섭 도자기(보드에 사진 없음)");
    expect(confirmGaps(ep, null)).toEqual([]);
    expect(confirmGapLine([])).toBeNull();
  });
});

describe("게시 알림 목록", () => {
  const postedAt = "2026-12-20T09:00:00Z";
  it("편 줄 기록이 먼저, 없으면 보드 체크가 올린 뒤에 켜졌을 때만 보냄으로 센다", () => {
    const v = notifyView(
      {
        postedAt,
        postNotifySkip: false,
        brands: [
          brand("a", { slideNo: 2, notifiedAt: "2026-12-20T10:00:00Z", notifiedVia: "dm" }),
          brand("b", { slideNo: 3, notifiedAt: null, notifiedVia: null }),
          brand("c", { slideNo: 4, notifiedAt: null, notifiedVia: null }),
        ],
      },
      new Map([
        ["b", { channel: "email" as const, checklist: { "post-notified": "2026-12-20T11:00:00Z" } }],
        ["c", { channel: "instagram" as const, checklist: { "post-notified": "2026-12-10T11:00:00Z" } }],
      ]),
    );
    expect(v.rows.map((r) => [r.participantId, r.via, r.from])).toEqual([
      ["a", "dm", "episode"],
      ["b", "email", "board"],
      ["c", null, null],
    ]);
    expect(v.rows[2].defaultVia).toBe("dm");
    expect(notifySummary(v)).toBe("알림 보낼 곳 3곳 / 보냄 2곳");
  });

  it("알림 안 함 편은 셀 곳이 없다", () => {
    const v = notifyView({ postedAt, postNotifySkip: true, brands: [brand("a")] }, new Map());
    expect(notifySummary(v)).toBe("알림 안 함");
    expect(viaOfChannel("x")).toBeNull();
  });
});
