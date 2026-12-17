import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Exhibition } from "@/lib/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const patch = vi.fn();
vi.mock("@/lib/api/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/client")>()),
  api: { patch: (...a: unknown[]) => patch(...a), post: vi.fn() },
}));

import { ExhibitionManager } from "./exhibition-manager";

const fair = {
  id: "exh_htd",
  slug: "hometabledeco-2026",
  name: "홈테이블데코페어 2026",
  venue: "코엑스 C홀, D홀",
  description: "",
  startDate: "2026-12-17",
  endDate: "2026-12-20",
  mapWidth: 3040,
  mapHeight: 1600,
  tips: {},
} as unknown as Exhibition;

describe("ExhibitionManager 수정 창", () => {
  beforeEach(() => patch.mockReset());

  it("지도 가로, 세로 칸이 있고 바꾼 값이 저장 요청에 실린다 — 도면이 커졌을 때 머지 없이 맞춘다(12-16)", async () => {
    patch.mockResolvedValue({ exhibition: fair });
    render(<ExhibitionManager exhibitions={[fair]} publish={{ states: "pending", canPublish: false }} />);
    fireEvent.click(screen.getByRole("button", { name: "수정" }));

    const width = screen.getByLabelText("지도 가로") as HTMLInputElement;
    const height = screen.getByLabelText("지도 세로") as HTMLInputElement;
    expect(width.value).toBe("3040");
    expect(height.value).toBe("1600");

    fireEvent.change(height, { target: { value: "3574" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith(
      "/api/exhibitions/exh_htd",
      expect.objectContaining({ mapWidth: 3040, mapHeight: 3574 }),
    );
  });

  it("범위 밖(100~10000) 값은 칸 아래 오류로 보이고 저장 요청을 보내지 않는다", async () => {
    render(<ExhibitionManager exhibitions={[fair]} publish={{ states: "pending", canPublish: false }} />);
    fireEvent.click(screen.getByRole("button", { name: "수정" }));
    fireEvent.change(screen.getByLabelText("지도 세로"), { target: { value: "20000" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() => expect(screen.getByLabelText("지도 세로")).toHaveAttribute("aria-invalid", "true"));
    expect(patch).not.toHaveBeenCalled();
  });
});
