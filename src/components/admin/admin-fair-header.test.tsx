import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import type { Exhibition } from "@/lib/types";
import { AdminFairHeader } from "./admin-fair-header";

const fair = (id: string, name: string, startDate: string) =>
  ({ id, name, slug: id, startDate, endDate: startDate }) as unknown as Exhibition;

describe("AdminFairHeader", () => {
  it("제목 아래에 고른 박람회를 적는다. 고르기는 레이아웃 위쪽 한 곳에만 있다(2026-12-07)", () => {
    const a = fair("a", "새해 준비상점 N.27", "2026-12-01");
    render(<AdminFairHeader title="분석" exhibitions={[a]} exhibition={a} />);
    const header = screen.getByRole("banner");
    expect(screen.getByRole("heading", { name: "분석" })).toBeInTheDocument();
    expect(header).toHaveTextContent("새해 준비상점 N.27 기준이에요");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("행사가 없으면 비었다고 적는다", () => {
    render(<AdminFairHeader title="분석" exhibition={undefined} />);
    expect(screen.getByRole("banner")).toHaveTextContent("고른 행사가 없어요");
  });
});
