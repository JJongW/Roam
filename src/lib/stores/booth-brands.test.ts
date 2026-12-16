import { beforeEach, describe, expect, it, vi } from "vitest";

const put = vi.fn();
const del = vi.fn();
const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  api: { put: (...a: unknown[]) => put(...a), del: (...a: unknown[]) => del(...a), get: (...a: unknown[]) => get(...a) },
  ApiClientError: class extends Error {},
}));

import { getShownRecords, registerBoothBrands, removeShownHeartViaBrand, useBoothBrandStore } from "./booth-brands";
import { BRAND_HEART_STORAGE_KEY, useBrandHeartStore } from "./brand-hearts";
import { isHearted, useVisitStore } from "./visit";
import { BOOTH_BRAND_CACHE_KEY } from "@/lib/brands/guest-hearts";

beforeEach(() => {
  localStorage.clear();
  useBrandHeartStore.setState({ hearts: {}, pending: {}, loaded: true });
  useBoothBrandStore.setState({ links: {} });
  useVisitStore.setState({ records: {}, hasPendingSync: false });
  put.mockReset().mockResolvedValue({});
  del.mockReset();
  get.mockReset();
});

describe("새 박람회 부스를 브랜드 하트로 칠하기(2026-12-16)", () => {
  it("지난 박람회 부스 하트의 브랜드가 새 박람회에 나오면 칠한다. 부스 하트 줄은 쓰지 않는다", () => {
    useVisitStore.setState({ records: { "old-1": { heart: true } } });
    registerBoothBrands(["old-1"], { "old-1": { e: "ex-A", n: "브랜드A" } });
    registerBoothBrands(["new-1", "new-2"], { "new-1": { e: "ex-A", n: "브랜드A" } });
    expect(isHearted(getShownRecords()["new-1"])).toBe(true);
    expect(isHearted(getShownRecords()["new-2"])).toBe(false);
    expect(useVisitStore.getState().records["new-1"]).toBeUndefined();
    expect(put).not.toHaveBeenCalled();
  });

  it("계정 브랜드 하트(로그인)로도 칠한다", () => {
    useBrandHeartStore.setState({ hearts: { "ex-A": "2026-12-01T00:00:00Z" }, pending: {}, loaded: true });
    registerBoothBrands(["new-1"], { "new-1": { e: "ex-A", n: null } });
    expect(isHearted(getShownRecords()["new-1"])).toBe(true);
  });

  it("서버가 준 부스 → 브랜드는 이 브라우저 캐시에도 남는다", () => {
    registerBoothBrands(["new-1"], { "new-1": { e: "ex-A", n: "브랜드A" } });
    expect(JSON.parse(localStorage.getItem(BOOTH_BRAND_CACHE_KEY) ?? "{}")["new-1"]).toEqual({ e: "ex-A", n: "브랜드A" });
  });

  it("빈 링크(조회 실패)는 알던 것을 지우지 않는다", () => {
    registerBoothBrands(["new-1"], { "new-1": { e: "ex-A", n: null } });
    registerBoothBrands(["new-1"], {});
    expect(useBoothBrandStore.getState().links["new-1"]).toBe("ex-A");
  });
});

describe("칠한 하트 빼기 = 브랜드 하트 빼기(11-24 규칙)", () => {
  it("로그인 전: 그 브랜드의 부스 하트를 끄고 되돌리면 살린다. 칠만 된 부스에는 쓰지 않는다", async () => {
    useVisitStore.setState({ records: { "old-1": { heart: true, memo: "메모" } } });
    registerBoothBrands(["old-1", "new-1"], { "old-1": { e: "ex-A", n: null }, "new-1": { e: "ex-A", n: null } });
    const r = removeShownHeartViaBrand("new-1", false);
    expect(r && r !== "failed").toBe(true);
    expect(isHearted(getShownRecords()["new-1"])).toBe(false);
    expect(isHearted(useVisitStore.getState().records["old-1"])).toBe(false);
    expect(useVisitStore.getState().records["old-1"]?.memo).toBe("메모");
    expect(useVisitStore.getState().records["new-1"]).toBeUndefined();
    if (!r || r === "failed") throw new Error("unreachable");
    expect(await r.undo()).toBe(true);
    expect(isHearted(useVisitStore.getState().records["old-1"])).toBe(true);
    expect(isHearted(getShownRecords()["new-1"])).toBe(true);
    expect(useVisitStore.getState().records["new-1"]).toBeUndefined();
  });

  it("로그인 전: 직접 남긴 브랜드 하트도 빼고 되돌리면 다시 남긴다", async () => {
    useBrandHeartStore.setState({ hearts: { "ex-A": "2026-12-01T00:00:00Z" }, pending: {}, loaded: true });
    registerBoothBrands(["new-1"], { "new-1": { e: "ex-A", n: null } });
    const r = removeShownHeartViaBrand("new-1", false);
    if (!r || r === "failed") throw new Error("expected removal");
    expect(useBrandHeartStore.getState().hearts["ex-A"]).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(BRAND_HEART_STORAGE_KEY) ?? "{}").pending["ex-A"]).toBe("remove");
    await r.undo();
    expect(useBrandHeartStore.getState().hearts["ex-A"]).toBeDefined();
  });

  it("로그인: 브랜드 하트 DELETE를 부르고 되돌리기는 서버가 끈 부스를 다시 켠다", async () => {
    useBrandHeartStore.setState({ hearts: { "ex-A": "2026-12-01T00:00:00Z" }, pending: {}, loaded: true });
    useVisitStore.setState({ records: { "old-1": { heart: true } } });
    registerBoothBrands(["old-1", "new-1"], { "old-1": { e: "ex-A", n: null }, "new-1": { e: "ex-A", n: null } });
    del.mockResolvedValue({ removed: true, source: "booth", unheartedBoothIds: ["old-1"] });
    const r = removeShownHeartViaBrand("new-1", true);
    if (!r || r === "failed") throw new Error("expected removal");
    expect(del).toHaveBeenCalledWith("/api/me/brand-hearts/ex-A");
    expect(isHearted(getShownRecords()["new-1"])).toBe(false);
    expect(await r.undo()).toBe(true);
    expect(put).toHaveBeenCalledWith("/api/me/notes/old-1", { heart: true });
    expect(isHearted(getShownRecords()["new-1"])).toBe(true);
    // 칠만 된 부스(new-1)에는 노트를 쓰지 않는다
    expect(put).not.toHaveBeenCalledWith("/api/me/notes/new-1", expect.anything());
  });

  it("이 부스 하트 하나뿐이면 null(원래 부스 하트 빼기 길)", () => {
    useVisitStore.setState({ records: { "new-1": { heart: true } } });
    registerBoothBrands(["new-1"], { "new-1": { e: "ex-A", n: null } });
    expect(removeShownHeartViaBrand("new-1", false)).toBeNull();
  });
});
