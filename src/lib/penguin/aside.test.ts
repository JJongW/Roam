import { describe, expect, it } from "vitest";
import { handoffText, parseAsideInbound, parseAsideSent } from "./aside";

const MAIL = `[새 연락]
종류: 메일
보낸 곳: <mailto:Hello@Brand.kr|Hello@Brand.kr>
브랜드: 일미터
제목: 사진 사용 문의
---
안녕하세요. 사진은 이 두 장 써 주세요.
게시 전에 한 번 보여 주실 수 있을까요?`;

describe("Aside 새 연락 형식", () => {
  it("메일을 읽는다(슬랙 mailto 표기를 풀고 소문자로)", () => {
    expect(parseAsideInbound(MAIL)).toEqual({
      ok: true,
      inbound: {
        kind: "email",
        from: "hello@brand.kr",
        brand: "일미터",
        subject: "사진 사용 문의",
        body: "안녕하세요. 사진은 이 두 장 써 주세요.\n게시 전에 한 번 보여 주실 수 있을까요?",
        noReply: false,
      },
    });
  });

  it("인스타는 @계정, 제목은 버린다", () => {
    const r = parseAsideInbound("[새 연락]\n종류: 인스타\n보낸 곳: @From.Ilmeter\n제목: 무시\n---\n네 좋아요!");
    expect(r).toEqual({ ok: true, inbound: { kind: "instagram", from: "from.ilmeter", brand: null, subject: null, body: "네 좋아요!", noReply: false } });
  });

  it("`답: 필요 없음`은 답할 필요 없는 말로 읽는다(2026-12-28 Ted)", () => {
    const ack = (v: string) => parseAsideInbound(`[새 연락]\n종류: 인스타\n보낸 곳: @a\n답: ${v}\n---\n감사합니다`);
    expect(ack("필요 없음")).toMatchObject({ ok: true, inbound: { noReply: true } });
    expect(ack("없음.")).toMatchObject({ ok: true, inbound: { noReply: true } });
    expect(ack("필요")).toMatchObject({ ok: true, inbound: { noReply: false } });
  });

  it("첫 줄이 다르면 이 형식이 아니다", () => {
    expect(parseAsideInbound("새 연락 왔어요")).toBeNull();
  });

  it("칸이 빠지면 이유를 준다", () => {
    expect(parseAsideInbound("[새 연락]\n종류: 메일\n보낸 곳: a@b.kr\n받은 글")).toMatchObject({ ok: false, reason: expect.stringContaining("---") });
    expect(parseAsideInbound("[새 연락]\n종류: 전화\n보낸 곳: a@b.kr\n---\n글")).toMatchObject({ ok: false, reason: expect.stringContaining("종류") });
    expect(parseAsideInbound("[새 연락]\n종류: 메일\n보낸 곳: 없음\n---\n글")).toMatchObject({ ok: false, reason: expect.stringContaining("메일 주소") });
    expect(parseAsideInbound("[새 연락]\n종류: 메일\n보낸 곳: a@b.kr\n---\n  ")).toMatchObject({ ok: false, reason: expect.stringContaining("비었") });
  });
});

describe("Aside 보냄 답", () => {
  it("보냄과 못 보냄", () => {
    expect(parseAsideSent("보냄")).toEqual({ kind: "sent" });
    expect(parseAsideSent("<@U0PENGUIN> 보냄.")).toEqual({ kind: "sent" });
    expect(parseAsideSent("못 보냄: 계정이 막혔어요")).toEqual({ kind: "failed", reason: "계정이 막혔어요" });
    expect(parseAsideSent("보냄 확인 부탁")).toBeNull();
  });
});

describe("넘기는 글", () => {
  it("첫 줄에 [보내 주세요]와 Aside 멘션, 메일이면 Re: 제목", () => {
    const t = handoffText({ asideUserId: "UASIDE", kind: "email", to: "a@b.kr", brand: "일미터", subject: "사진 사용 문의", draftId: "d1", body: "안녕하세요.\n감사합니다." });
    const lines = t.split("\n");
    expect(lines[0]).toBe("[보내 주세요] <@UASIDE>");
    expect(t).toContain("종류: 메일\n받는 곳: a@b.kr\n브랜드: 일미터\n제목: Re: 사진 사용 문의\n초안: d1\n---\n안녕하세요.\n감사합니다.\n---\n");
    expect(t).not.toMatch(/[·]|전시/);
  });

  it("인스타는 @계정, 제목 없음", () => {
    const t = handoffText({ asideUserId: "UASIDE", kind: "instagram", to: "from.ilmeter", brand: "일미터", subject: "x", draftId: "d1", body: "본문" });
    expect(t).toContain("받는 곳: @from.ilmeter");
    expect(t).not.toContain("제목:");
  });
});
