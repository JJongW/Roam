import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VocInbox } from "./voc-inbox";
import { vocTags } from "@/lib/voc/view";
import type { VocFeedback } from "@/lib/types";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const f: VocFeedback = {
  id: "11111111-1111-4111-8111-111111111111",
  createdAt: "2026-12-08T05:20:00Z",
  source: "app",
  entry: "romi",
  platform: "ios",
  appVersion: "1.0.1",
  exhibitionSlug: "newyear-store-2026",
  screen: "UI 7-01",
  userId: "u1",
  deviceId: "d1",
  text: "길 안내가 헷갈렸어요",
  status: "new",
  tags: [],
  sourceRef: null,
  addedBy: null,
  author: null,
  removedAt: null,
  removedBy: null,
  topicCheckedAt: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("VOC 받은함", () => {
  it("꼬리표: 입구, 플랫폼과 버전, 행사와 화면, 로그인 여부(계정 id는 내지 않음)", () => {
    expect(vocTags(f, () => "새해 준비상점").map((t) => t.value)).toEqual([
      "로미 시트",
      "iOS 1.0.1",
      "새해 준비상점, UI 7-01",
      "로그인함",
    ]);
    expect(vocTags({ ...f, exhibitionSlug: null, screen: null, userId: null }, () => undefined).slice(2).map((t) => t.value)).toEqual([
      "행사 없음",
      "로그인 안 함",
    ]);
  });

  it("상태 단추: 새 의견 → 읽음 → 처리함, 서버에 보낸다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { feedback: f } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<VocInbox items={[{ feedback: f, tags: vocTags(f, () => "새해 준비상점") }]} />);
    expect(screen.getAllByText("길 안내가 헷갈렸어요").length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole("button", { name: /상태: 새 의견/ }));
    expect(await screen.findByRole("button", { name: /상태: 읽음/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /상태: 읽음/ }));
    expect(await screen.findByRole("button", { name: /상태: 처리함/ })).toBeInTheDocument();

    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map((c) => [c[0], JSON.parse(String(c[1].body))])).toEqual([
      [`/api/admin/voc/${f.id}`, { status: "read" }],
      [`/api/admin/voc/${f.id}`, { status: "done" }],
    ]);
  });

  it("상태를 못 바꾸면 그대로 둔다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "운영자 인증이 필요해요" } }), { status: 401 })),
    );
    render(<VocInbox items={[{ feedback: f, tags: [] }]} />);
    await userEvent.click(screen.getByRole("button", { name: /상태: 새 의견/ }));
    expect(await screen.findByRole("button", { name: /상태: 새 의견/ })).toBeEnabled();
  });

  it("앱 안 의견엔 빼기 단추가 없고, 옮겨 온 줄은 빼면 목록에서 사라진다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: {} }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const g: VocFeedback = { ...f, id: "22222222-2222-4222-8222-222222222222", source: "brand_reply", entry: null, platform: null, text: "지도가 편했어요", addedBy: "ai", author: "일미터" };
    render(
      <VocInbox
        items={[
          { feedback: g, tags: vocTags(g, () => undefined) },
          { feedback: f, tags: vocTags(f, () => undefined) },
        ]}
      />,
    );
    expect(screen.getByText("브랜드")).toBeInTheDocument();
    expect(screen.getAllByText("일미터").length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: "VOC에서 빼기" }));
    expect(fetchMock).toHaveBeenCalledWith(`/api/admin/voc/${g.id}/remove`, expect.objectContaining({ method: "POST" }));
    expect(await screen.findByRole("button", { name: /상태: 새 의견/ })).toBeInTheDocument();
    expect(screen.queryByText("지도가 편했어요")).toBeNull();
    expect(screen.queryByRole("button", { name: "VOC에서 빼기" })).toBeNull();
  });
});

describe("새 목록 받기", () => {
  it("붙여 넣기 뒤 새로 받은 목록을 바로 보인다", () => {
    const g: VocFeedback = { ...f, id: "33333333-3333-4333-8333-333333333333", source: "instagram_dm", entry: null, platform: null, text: "방금 붙여 넣은 DM" };
    const { rerender } = render(<VocInbox items={[{ feedback: f, tags: vocTags(f, () => undefined) }]} />);
    expect(screen.queryByText("방금 붙여 넣은 DM")).toBeNull();
    rerender(
      <VocInbox
        items={[
          { feedback: g, tags: vocTags(g, () => undefined) },
          { feedback: f, tags: vocTags(f, () => undefined) },
        ]}
      />,
    );
    expect(screen.getAllByText("방금 붙여 넣은 DM").length).toBeGreaterThan(0);
  });
});
