import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PenguinDraft, PenguinInbound } from "@/lib/penguin/store";
import { AsideInbox, AsideThread } from "./aside-inbox";

const draft = (id: string, status: PenguinDraft["status"], createdAt: string, participantId = "pt_a"): PenguinDraft => ({
  id,
  channel: "C1",
  threadTs: "1.0",
  listNo: 1,
  participantId,
  exhibitionId: "ex",
  brand: "브랜드",
  kind: "instagram",
  recipient: "@brand",
  subject: null,
  body: `${id} 본문`,
  warnings: [],
  status,
  messageTs: null,
  createdBy: null,
  createdAt,
});
const inbound: PenguinInbound = {
  id: "in1",
  participantId: "pt_a",
  exhibitionId: "ex",
  kind: "email",
  sender: "hello@brand.kr",
  subject: "사진 보내요",
  body: "소개해주시면 감사하죠~\n사진 파일입니다 :)",
  channel: "C1",
  ts: "2.0",
  createdAt: "2026-12-05T03:54:00Z",
};

describe("AsideInbox", () => {
  it("기록이 없으면 기록 없음", () => {
    render(<AsideInbox feed={{ drafts: [], inbound: [] }} nameOf={() => undefined} onBrand={() => {}} />);
    expect(screen.getAllByText("기록 없음")).toHaveLength(2);
  });

  it("열린 요청이 먼저, 원문은 고치지 않고, 브랜드를 누르면 그 출전을 연다", () => {
    const onBrand = vi.fn();
    render(
      <AsideInbox
        feed={{ drafts: [draft("d1", "sent", "2026-12-07T08:00:00Z"), draft("d2", "handed", "2026-12-06T08:00:00Z")], inbound: [inbound] }}
        nameOf={(pid) => (pid === "pt_a" ? "이자가" : undefined)}
        onBrand={onBrand}
      />,
    );
    const states = screen.getAllByText(/^(열린 요청|Aside가 보냄)$/).map((e) => e.textContent);
    expect(states).toEqual(["열린 요청", "Aside가 보냄"]);
    expect(screen.getByText(/소개해주시면 감사하죠~/).textContent).toBe(inbound.body);
    expect(screen.getByText(/이 행사 1건/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "이자가" })[0]);
    expect(onBrand).toHaveBeenCalledWith("pt_a");
    expect(document.body.textContent).not.toMatch(/전시|·/);
  });

  it("읽지 못했으면 그렇게 말한다", () => {
    render(<AsideInbox feed={null} nameOf={() => undefined} onBrand={() => {}} />);
    expect(screen.getByText("Aside 기록을 읽지 못했어요")).toBeInTheDocument();
  });
});

describe("AsideThread", () => {
  it("브랜드 칸에는 그 브랜드의 원문과 넘긴 답장", () => {
    render(<AsideThread feed={{ drafts: [draft("d1", "handed", "2026-12-07T08:00:00Z")], inbound: [inbound] }} />);
    expect(screen.getByText("Aside와 주고받은 원문")).toBeInTheDocument();
    expect(screen.getByText("d1 본문")).toBeInTheDocument();
    expect(screen.getByText("hello@brand.kr", { exact: false })).toBeInTheDocument();
  });
});
