import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VocComments, daysLeft } from "./voc-comments";
import type { IgComment } from "@/lib/types";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const NOW = Date.parse("2026-12-09T00:00:00Z");
const c: IgComment = {
  commentId: "17900000001",
  mediaId: "m1",
  parentId: null,
  fromId: "u1",
  fromUsername: "visitor_kim",
  text: "010-1234-5678로 연락 주세요. 몇 시까지 하나요?",
  receivedAt: "2026-12-08T00:00:00Z",
  aiVerdict: "skip",
  aiReason: "해당 없음",
  aiCheckedAt: "2026-12-08T00:15:00Z",
  vocFeedbackId: null,
  pickedBy: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("VOC로 안 간 인스타 댓글", () => {
  it("남은 날은 받은 날부터 90일", () => {
    expect(daysLeft("2026-12-08T00:00:00Z", NOW)).toBe(89);
    expect(daysLeft("2026-01-01T00:00:00Z", NOW)).toBe(0);
  });

  it("목록은 계정과 전화번호를 가리고, 올리면 목록에서 빠진다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { feedbackId: "v1", created: true } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<VocComments comments={[c]} nowMs={NOW} />);
    expect(screen.getByText("@vi***")).toBeInTheDocument();
    expect(screen.getByText(/\(전화번호\)로 연락 주세요/)).toBeInTheDocument();
    expect(screen.queryByText(/010-1234-5678/)).toBeNull();
    expect(screen.getByText("AI 판단: 해당 없음")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "VOC로 올리기" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/voc/comments/17900000001", expect.objectContaining({ method: "POST" }));
    expect(await screen.findByText("기록 없음. VOC로 안 간 댓글이 없어요.")).toBeInTheDocument();
  });
});
