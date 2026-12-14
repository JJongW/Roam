import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BoothCardV2 } from "./booth-card";
import { isHearted, useVisitStore } from "@/lib/stores/visit";
import { label, system } from "@/lib/copy/v1";
import type { BoothListItem } from "@/lib/types";

vi.mock("@/lib/stores/visit", async (orig) => {
  const mod = await orig<typeof import("@/lib/stores/visit")>();
  return { ...mod, pushNote: vi.fn(async () => {}) };
});

const trackSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/app-track", async (orig) => {
  const mod = await orig<typeof import("@/lib/analytics/app-track")>();
  return { ...mod, track: trackSpy };
});

const booth = {
  id: "b1",
  name: "디어더스레드",
  code: "J-19",
  categoryId: "c1",
  description: "",
  tags: [],
} as unknown as BoothListItem;

beforeEach(() => {
  useVisitStore.setState({ records: {} });
});

describe("지도 부스 카드 확인 알림(2026-11-27 Ted, 위 토스트)", () => {
  it("다녀왔어요를 끄면 카드에 스낵바를 두지 않고 onConfirm으로 넘긴다", async () => {
    useVisitStore.getState().setVisited("b1", true);
    const onConfirm = vi.fn();
    render(
      <BoothCardV2 booth={booth} categories={[]} exhibitionSlug="sdf" onConfirm={onConfirm} />,
    );
    await userEvent.click(screen.getByRole("button", { name: new RegExp(label.visited) }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0]).toMatchObject({
      message: system.visitRemoved(booth.name, false),
      actionLabel: label.undo,
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("하트를 빼면 onConfirm으로 넘기고 되돌리기가 기록을 돌린다", async () => {
    useVisitStore.getState().setHeart("b1", true);
    const onConfirm = vi.fn();
    render(
      <BoothCardV2 booth={booth} categories={[]} exhibitionSlug="sdf" onConfirm={onConfirm} />,
    );
    await userEvent.click(screen.getByRole("button", { name: label.heartRemove }));
    const s = onConfirm.mock.calls[0][0];
    expect(s.message).toBe(system.heartRemoved(booth.name));
    expect(screen.queryByRole("status")).toBeNull();
    s.onAction();
    expect(isHearted(useVisitStore.getState().records.b1)).toBe(true);
  });

  it("onConfirm이 없으면 예전처럼 카드 위에 스낵바를 둔다", async () => {
    useVisitStore.getState().setVisited("b1", true);
    render(<BoothCardV2 booth={booth} categories={[]} exhibitionSlug="sdf" />);
    await userEvent.click(screen.getByRole("button", { name: new RegExp(label.visited) }));
    expect(screen.getByRole("status").textContent).toContain(booth.name);
  });
});

describe("로그인 제안은 늘 위(5-03, 12-12 Ted AB-1 접음)", () => {
  it("처음 하트를 남기면 화면 맨 위에 뜨고, 기록에 variant 없이 iOS와 같은 placement snackbar_top을 싣는다", async () => {
    trackSpy.mockClear();
    window.localStorage.setItem("roam.ab.loginPromptPosition", "bottom");
    const { container } = render(
      <BoothCardV2 booth={booth} categories={[]} exhibitionSlug="sdf" />,
    );
    await userEvent.click(screen.getByRole("button", { name: label.heartAdd }));
    const bar = screen.getByRole("status");
    expect(bar.textContent).toContain(system.loginPrompt);
    // 카드 안(아래 자리)이 아니라 body 맨 위로 옮겨 그린다. 기기에 남은 옛 A/B 값은 읽지 않는다.
    expect(container.contains(bar)).toBe(false);
    expect((bar.closest(".fixed") as HTMLElement).className).toContain("top-0");

    const shown = trackSpy.mock.calls.find((c) => c[0] === "login_prompt_shown");
    expect(shown?.[1]).toMatchObject({ screen: "UI 5-03", props: { placement: "snackbar_top", source: "heart_snackbar" } });
    expect(shown?.[1].props).not.toHaveProperty("variant");

    await userEvent.click(screen.getByRole("button", { name: label.login }));
    const tap = trackSpy.mock.calls.find((c) => c[0] === "login_prompt_tap");
    expect(tap?.[1]).toMatchObject({ screen: "UI 5-03", props: { placement: "snackbar_top", source: "heart_snackbar" } });
    expect(tap?.[1].props).not.toHaveProperty("variant");
  });
});
