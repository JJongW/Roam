import { describe, expect, it } from "vitest";
import { decisionTime, metricAlertRef, sourceHref, splitDecisions, titleFromText, type DecisionItem } from "./decision-inbox";

const item = (o: Partial<DecisionItem>): DecisionItem => ({
  id: "a",
  title: "t",
  body: null,
  sourceKind: "voc",
  sourceRef: null,
  sourceHref: null,
  movedBy: null,
  createdAt: "2026-12-08T00:00:00.000Z",
  status: "open",
  answer: null,
  answeredBy: null,
  answeredAt: null,
  documentedAt: null,
  documentedBy: null,
  docPath: null,
  ...o,
});

describe("결정으로 넘어온 것(순수)", () => {
  it("열린 것은 최근 먼저, 닫힌 것은 닫은 때 최근 먼저", () => {
    const { open, closed } = splitDecisions([
      item({ id: "o1", createdAt: "2026-12-07T00:00:00.000Z" }),
      item({ id: "o2", createdAt: "2026-12-08T00:00:00.000Z" }),
      item({ id: "c1", status: "decided", answer: "x", answeredAt: "2026-12-08T02:00:00.000Z" }),
      item({ id: "c2", status: "dropped", answeredAt: "2026-12-08T05:00:00.000Z" }),
    ]);
    expect(open.map((d) => d.id)).toEqual(["o2", "o1"]);
    expect(closed.map((d) => d.id)).toEqual(["c2", "c1"]);
  });

  it("출처 링크는 관리자 안 주소만", () => {
    expect(sourceHref("voc", "abc")).toBe("/admin/voc?id=abc");
    expect(sourceHref("metric_alert", metricAlertRef({ fairId: "exh_x", kind: "heart-drop" }, "2026-12-08"))).toBe("/admin/metrics?fair=exh_x");
    expect(sourceHref("other", "anything")).toBeNull();
    expect(sourceHref("voc", null)).toBeNull();
  });

  it("시각은 KST, 제목은 원문 앞부분", () => {
    expect(decisionTime("2026-12-08T12:40:00.000Z")).toBe("12-08 21:40");
    expect(titleFromText("  줄\n바꿈  ")).toBe("줄 바꿈");
    expect(titleFromText("가".repeat(80))).toHaveLength(60);
  });
});
