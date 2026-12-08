import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VocBoard } from "./voc-board";
import { groupByTopic, vocTags } from "@/lib/voc/view";
import type { VocFeedback } from "@/lib/types";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const mk = (i: number, tag: string): VocFeedback => ({
  id: `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`,
  createdAt: "2026-12-08T05:20:00Z",
  source: "app",
  entry: "romi",
  platform: "ios",
  appVersion: null,
  exhibitionSlug: null,
  screen: null,
  userId: null,
  deviceId: null,
  text: `의견 ${i}`,
  status: "new",
  tags: [tag],
  sourceRef: null,
  addedBy: null,
  author: null,
  removedAt: null,
  removedBy: null,
  topicCheckedAt: null,
});

const board = (n: number) => {
  const fs = Array.from({ length: n }, (_, i) => mk(i + 1, i % 2 ? "지도 로딩" : "부스 검색"));
  return <VocBoard items={fs.map((f) => ({ feedback: f, tags: vocTags(f, () => undefined) }))} groups={groupByTopic(fs, () => undefined)} />;
};

describe("VOC 첫 화면", () => {
  it("30건까지는 받은함이 먼저", () => {
    render(board(30));
    expect(screen.getByRole("tab", { name: "받은함" })).toHaveAttribute("aria-selected", "true");
  });

  it("30건이 넘으면 주제 묶음이 먼저, 묶음을 누르면 그 원문만", async () => {
    render(board(31));
    expect(screen.getByRole("tab", { name: "주제 묶음" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("button", { name: /지도 로딩/ }));
    expect(screen.getByRole("heading", { name: "지도 로딩, 원문 15건" })).toBeInTheDocument();
    expect(screen.queryByText("의견 1")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "주제 묶음으로" }));
    expect(screen.getByRole("button", { name: /부스 검색/ })).toBeInTheDocument();
  });
});
