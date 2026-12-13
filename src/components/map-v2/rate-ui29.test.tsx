import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HeartPickScreen, PickOneScreen, SwipeDeckScreen } from "./rate-ui29";
import { useVisitStore } from "@/lib/stores/visit";
import { readRateState } from "@/lib/rating/ui29";



// Node 25의 내장 localStorage가 jsdom 것을 가려 clear, setItem이 없다(fair-entry.test.ts도 같은 이유로 깨진다).
// 방문 기록 저장소(zustand persist)가 불러올 때 잡으므로 import보다 먼저 메모리 저장소로 바꾼다.
vi.hoisted(() => {
  const m = new Map<string, string>();
  const storage = {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null,
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  if (typeof window !== "undefined") Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
});

vi.mock("@/lib/api/client", () => ({ api: { put: vi.fn(async () => ({ taste: null })) } }));

const items = [
  { id: "a", name: "나무손", place: "A홀 A07" },
  { id: "b", name: "꽃잠", place: "A홀 A13" },
];

beforeEach(() => {
  window.localStorage.clear();
  useVisitStore.setState({
    records: { a: { visited: true }, b: { visited: true, verdict: "good" } },
  });
});

describe("E5 하나만 꼽기(UI 29-05)", () => {
  it("안 골랐으면 단추가 꺼져 있고, 고르면 이름을 받는다. 꼽으면 verdict=좋았어요", async () => {
    const onPicked = vi.fn();
    render(<PickOneScreen slug="f" items={items} onBack={() => {}} onLater={() => {}} onPicked={onPicked} />);
    expect(screen.getByRole("button", { name: "한 곳 고르기" })).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: /꽃잠/ }));
    await userEvent.type(screen.getByPlaceholderText("어떤 점이 좋았는지 한 줄"), "색이 좋았어요");
    await userEvent.click(screen.getByRole("button", { name: "꽃잠 꼽기" }));
    // 이미 좋았어요였어도 풀리지 않는다(토글 아님).
    expect(useVisitStore.getState().records.b).toMatchObject({ verdict: "good", memo: "색이 좋았어요" });
    expect(useVisitStore.getState().records.a?.verdict).toBeUndefined();
    expect(readRateState("f").pickedId).toBe("b");
    expect(onPicked).toHaveBeenCalledWith(items[1], true);
  });
});

describe("E3 넘기며 고르기(UI 29-03)", () => {
  it("단추로 고르면 다음 카드, 되돌리기로 앞 카드와 평가가 돌아온다", async () => {
    render(<SwipeDeckScreen slug="f" items={items} onLater={() => {}} onDone={() => {}} />);
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "아니었어요" }));
    expect(useVisitStore.getState().records.a?.verdict).toBe("bad");
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "되돌리기" }));
    expect(useVisitStore.getState().records.a?.verdict).toBeUndefined();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
  });

  it("터치로 위로 넘기면 남기지 않고 넘긴 곳으로만 적는다. 마지막이면 끝", () => {
    const onDone = vi.fn();
    render(<SwipeDeckScreen slug="f" items={[items[0]]} onLater={() => {}} onDone={onDone} />);
    const card = screen.getByText("나무손").closest("div[style]") as HTMLElement;
    card.setPointerCapture = () => {};
    fireEvent.pointerDown(card, { pointerType: "touch", pointerId: 1, clientX: 100, clientY: 300 });
    fireEvent.pointerMove(card, { pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(card, { pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100 });
    expect(useVisitStore.getState().records.a?.verdict).toBeUndefined();
    expect(readRateState("f").passed).toEqual(["a"]);
    expect(onDone).toHaveBeenCalledWith(1, expect.objectContaining({ actionLabel: "되돌리기" }));
  });

  it("마우스로 끌면 넘어가지 않는다(마우스는 단추로)", () => {
    const onDone = vi.fn();
    render(<SwipeDeckScreen slug="f" items={[items[0]]} onLater={() => {}} onDone={onDone} />);
    const card = screen.getByText("나무손").closest("div[style]") as HTMLElement;
    fireEvent.pointerDown(card, { pointerType: "mouse", pointerId: 1, clientX: 100, clientY: 300 });
    fireEvent.pointerMove(card, { pointerType: "mouse", pointerId: 1, clientX: 400, clientY: 300 });
    fireEvent.pointerUp(card, { pointerType: "mouse", pointerId: 1, clientX: 400, clientY: 300 });
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe("E6 알림 없는 판(UI 29-06 E6-2n)", () => {
  it("이미 하트 있는 곳만 켜진 채로 시작하고, 누르면 같은 heart로 남는다. 다 했어요는 켜진 곳 수", async () => {
    useVisitStore.setState({ records: { a: { visited: true }, b: { visited: true, heart: true } } });
    const onDone = vi.fn();
    render(<HeartPickScreen slug="f" items={items} onLater={() => {}} onDone={onDone} />);
    expect(screen.getByText("A홀 A13, 이미 하트를 남긴 곳")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "나무손 하트 남기기" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "나무손 하트 남기기" }));
    expect(useVisitStore.getState().records.a?.heart).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "다 했어요" }));
    expect(onDone).toHaveBeenCalledWith(2);
  });
});
