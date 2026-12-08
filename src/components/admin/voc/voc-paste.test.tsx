import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VocPaste } from "./voc-paste";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

afterEach(() => vi.unstubAllGlobals());

describe("인스타 DM 붙여 넣기", () => {
  it("빈 글이면 못 누르고, 붙여 넣으면 글과 계정을 보내고 비운다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: {} }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<VocPaste />);
    const button = screen.getByRole("button", { name: "붙여 넣기" });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText("DM 글"), "부스 검색이 안 돼요");
    await userEvent.type(screen.getByLabelText(/보낸 계정/), "@visitor_kim");
    await userEvent.click(button);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ text: "부스 검색이 안 돼요", author: "@visitor_kim" });
    expect(refresh).toHaveBeenCalled();
    expect(screen.getByLabelText("DM 글")).toHaveValue("");
  });
});
