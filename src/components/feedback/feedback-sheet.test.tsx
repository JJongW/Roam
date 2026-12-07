import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FeedbackSheet } from "./feedback-sheet";
import { feedback } from "@/lib/copy/v1";

afterEach(() => vi.unstubAllGlobals());

const field = () => screen.getByRole("textbox", { name: feedback.placeholder });

describe("의견 보내기 시트", () => {
  it("빈 글이면 보내지 않고 한 글자 이상 적어 달라고 한다", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<FeedbackSheet entry="settings" onClose={() => {}} />);
    await userEvent.type(field(), "   ");
    await userEvent.click(screen.getByRole("button", { name: feedback.send }));
    expect(screen.getByRole("alert")).toHaveTextContent(feedback.empty);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("보내지 못하면 적은 글을 그대로 두고 알린다. 다시 누르면 보내진다", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "not-ready" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<FeedbackSheet entry="romi" exhibitionSlug="newyear-store-2026" screen="UI 7-01" onClose={() => {}} />);
    await userEvent.type(field(), "길 안내가 헷갈렸어요");
    await userEvent.click(screen.getByRole("button", { name: feedback.send }));
    expect(await screen.findByRole("alert")).toHaveTextContent(feedback.failed);
    expect(field()).toHaveValue("길 안내가 헷갈렸어요");

    const sent = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(sent).toMatchObject({
      entry: "romi",
      platform: "web",
      text: "길 안내가 헷갈렸어요",
      exhibitionSlug: "newyear-store-2026",
      screen: "UI 7-01",
    });

    await userEvent.click(screen.getByRole("button", { name: feedback.send }));
    expect(await screen.findByText(feedback.thanksTitle)).toBeInTheDocument();
    expect(screen.getByText(feedback.thanksBody)).toBeInTheDocument();
  });

  it("네트워크가 끊겨도 글을 지우지 않는다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    render(<FeedbackSheet entry="recap" onClose={() => {}} />);
    await userEvent.type(field(), "가격 정보가 있으면 좋겠어요");
    await userEvent.click(screen.getByRole("button", { name: feedback.send }));
    expect(await screen.findByRole("alert")).toHaveTextContent(feedback.failed);
    expect(field()).toHaveValue("가격 정보가 있으면 좋겠어요");
  });

  it("로미 입구는 로미 머리, 나머지는 의견 보내기 제목과 설명", () => {
    const { unmount } = render(<FeedbackSheet entry="romi" onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: feedback.romiTitle })).toBeInTheDocument();
    expect(screen.getByText(feedback.romiLine)).toBeInTheDocument();
    unmount();
    render(<FeedbackSheet entry="settings" onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: feedback.title })).toBeInTheDocument();
    expect(screen.getByText(feedback.body)).toBeInTheDocument();
  });
});
