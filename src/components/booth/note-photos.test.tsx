// 메모 사진은 로그인해야(Ted 12-08): 로그인 안 했으면 올리지 않고 안내와 로그인 버튼, 401이면 같은 안내.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  openLogin: vi.fn(),
  upload: vi.fn(),
}));
vi.mock("@/lib/stores/auth", () => {
  const state = () => ({ user: h.user, openLogin: h.openLogin });
  const useAuthStore = (sel: (s: ReturnType<typeof state>) => unknown) => sel(state());
  useAuthStore.getState = state;
  return { useAuthStore };
});
vi.mock("@/lib/stores/visit", () => {
  const state = { records: {}, setPhotos: vi.fn() };
  return { useVisitStore: (sel: (s: typeof state) => unknown) => sel(state), pushNote: vi.fn() };
});
vi.mock("@/lib/notes/upload-photo", () => ({
  uploadNotePhoto: h.upload,
  NOTE_PHOTO_MAX_COUNT: 4,
  NOTE_PHOTO_MAX_MB: 20,
}));
vi.mock("@/lib/i18n/provider", async () => {
  const { DICTS } = await import("@/lib/i18n/dictionaries");
  const ko = DICTS.ko as unknown as Record<string, Record<string, string>>;
  return { useT: () => (k: string) => { const [a, b] = k.split("."); return ko[a]?.[b] ?? k; } };
});

import { NotePhotos } from "./note-photos";
import { ApiClientError } from "@/lib/api/client";

beforeEach(() => {
  h.user = null;
  h.openLogin.mockReset();
  h.upload.mockReset();
});

describe("NotePhotos 로그인", () => {
  it("로그인 안 했으면 사진 넣기를 눌러도 올리지 않고 안내와 로그인 버튼(로그인 시트)", async () => {
    const u = userEvent.setup();
    const { container } = render(<NotePhotos boothId="b1" />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const clicked = vi.spyOn(input, "click");
    await u.click(screen.getByRole("button", { name: "사진 첨부" }));
    expect(clicked).not.toHaveBeenCalled();
    expect(screen.getByText(/사진은 로그인하면 넣을 수 있어요/)).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "로그인" }));
    expect(h.openLogin).toHaveBeenCalledWith("note_photo");
  });

  it("로그인했는데 올리다 401(세션 만료)이면 같은 안내", async () => {
    h.user = { id: "u1" };
    h.upload.mockRejectedValue(new ApiClientError({ code: "UNAUTHORIZED", message: "로그인이 필요해요" }, 401));
    const u = userEvent.setup();
    const { container } = render(<NotePhotos boothId="b1" />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await u.upload(input, new File(["x"], "a.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText(/사진은 로그인하면 넣을 수 있어요/)).toBeInTheDocument();
    expect(h.upload).toHaveBeenCalledTimes(1);
  });
});
