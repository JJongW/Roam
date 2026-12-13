import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import {
  PlacedSnackbar,
  QueuedSnackbar,
  Snackbar,
  TopSnackbar,
  queueSnackbar,
  takeQueuedSnackbar,
} from "./snackbar";

describe("v2 스낵바", () => {
  it("맡겨 둔 문구는 한 번만 꺼낸다(15-10, 15-13)", () => {
    queueSnackbar("로그아웃했어요");
    expect(takeQueuedSnackbar()).toBe("로그아웃했어요");
    expect(takeQueuedSnackbar()).toBeNull();
  });

  it("도착한 화면이 열리면 맡겨 둔 문구를 띄운다", () => {
    queueSnackbar("계정을 지웠어요");
    act(() => {
      render(<QueuedSnackbar />);
    });
    expect(screen.getByRole("status").textContent).toContain("계정을 지웠어요");
  });

  it("행동 단추는 누르는 영역 44(min-h-v2-x11, min-w-v2-x11)", () => {
    render(
      <Snackbar
        state={{ key: 1, message: "하트를 뺐어요", actionLabel: "되돌리기", onAction: () => {} }}
        onClose={() => {}}
      />,
    );
    const btn = screen.getByRole("button", { name: "되돌리기" });
    expect(btn.className).toContain("min-h-v2-x11");
    expect(btn.className).toContain("min-w-v2-x11");
  });

  it("행동 글자는 반전 바탕용 브랜드 글자, 그림자는 s3(Roam-design #63, 11-25)", () => {
    render(
      <Snackbar
        state={{ key: 1, message: "하트를 뺐어요", actionLabel: "되돌리기", onAction: () => {} }}
        onClose={() => {}}
      />,
    );
    const btn = screen.getByRole("button", { name: "되돌리기" });
    expect(btn.className).toContain("text-v2-fg-brand-inverted");
    expect(btn.className).not.toContain("text-v2-fg-on-neutral-solid");
    const bar = screen.getByRole("status");
    expect(bar.className).toContain("shadow-v2-s3");
    expect(bar.className).toContain("min-h-v2-x12");
  });
});

describe("지도 토스트 자리 TopSnackbar(12-12 Ted 최상단)", () => {
  const animate = vi.fn<(frames: Keyframe[], opts?: KeyframeAnimationOptions) => { cancel: () => void }>(
    () => ({ cancel: () => {} }),
  );
  const setReduce = (reduce: boolean) =>
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: reduce, addEventListener() {}, removeEventListener() {} })),
    );
  afterEach(() => {
    animate.mockClear();
    vi.unstubAllGlobals();
    // @ts-expect-error jsdom엔 없어 테스트에서만 붙였다 뗀다
    delete HTMLElement.prototype.animate;
  });

  it("body 맨 위, 안전 영역 아래(pt-safe)에 뜬다. 오프라인 띠가 있으면 pt-safe가 띠만큼 내려간다", () => {
    setReduce(false);
    render(<TopSnackbar state={{ key: 1, message: "하트를 뺐어요" }} onClose={() => {}} />);
    const box = screen.getByRole("status").closest(".fixed") as HTMLElement;
    expect(box.parentElement).toBe(document.body);
    expect(box.className).toContain("top-0");
    expect(box.className).toContain("pt-safe");
    expect(box.className).toContain("z-50");
  });

  it("위에서 내려오고, 움직임 줄이기면 옅어지기만 한다", () => {
    HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
    setReduce(false);
    const { unmount } = render(
      <TopSnackbar state={{ key: 1, message: "다녀왔어요" }} onClose={() => {}} />,
    );
    expect(animate.mock.calls[0][0]).toEqual([
      { opacity: 0, transform: "translateY(-100%)" },
      { opacity: 1, transform: "translateY(0)" },
    ]);
    unmount();

    setReduce(true);
    render(<TopSnackbar state={{ key: 2, message: "다녀왔어요" }} onClose={() => {}} />);
    expect(animate.mock.calls[1][0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it("알림이 없으면 아무것도 그리지 않는다", () => {
    const { container } = render(<TopSnackbar state={null} onClose={() => {}} />);
    expect(container.innerHTML).toBe("");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("로그인 제안은 어느 화면에서든 위 하나(12-12 Ted, AB-1 접음)", () => {
  it("top이 붙은 알림은 body 맨 위(TopSnackbar)로 옮겨 그린다", () => {
    const { container } = render(
      <PlacedSnackbar state={{ key: 1, message: "로그인", top: true }} onClose={() => {}} />,
    );
    const box = screen.getByRole("status").closest(".fixed") as HTMLElement;
    expect(box.parentElement).toBe(document.body);
    expect(box.className).toContain("top-0");
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it("top이 없으면 그 화면 자리(아래)에 그대로 그린다", () => {
    const { container } = render(
      <PlacedSnackbar state={{ key: 1, message: "하트를 뺐어요" }} onClose={() => {}} />,
    );
    expect(container.querySelector('[role="status"]')).not.toBeNull();
  });
});
