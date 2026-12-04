import { describe, expect, it } from "vitest";
import {
  brandSentSource,
  extractBrandIntro,
  isOrganizerPhotosField,
  organizerNoOfBooth,
  parseReceivedMd,
  permissionEvidence,
  photoOrigin,
  planReceivedIntake,
  receivedManifestSchema,
  scanToManifest,
  splitFolder,
  type ReceivedManifest,
} from "./received-intake";
import type { ExhibitorGraph, ProfileField } from "@/lib/types";

const SHA = "a".repeat(64);
const SHA2 = "b".repeat(64);

const md = (tail: string) => `# 꽃잠 소개

새해 준비상점 공식 사이트 브랜드 소개를 원문 그대로 옮겼어요.

- 회사: 꽃잠
- 인스타: @kkotjam (다른 행사 기록)
- 주최 측 브랜드 번호: 66 (Roam 임시 부스 코드 NY66)

## 브랜드 소개

주최 측이 쓴 소개입니다.

## 새해 추천 아이템

새해 아이템이에요.
${tail}`;

describe("parseReceivedMd", () => {
  it("번호, 인스타, 칸을 읽는다(NFD도 NFC로)", () => {
    const p = parseReceivedMd(md("").normalize("NFD"));
    expect(p.organizerNo).toBe(66);
    expect(p.instagram).toBe("kkotjam");
    expect(p.title).toBe("꽃잠");
    expect(p.sections.map((s) => s.heading)).toEqual(["브랜드 소개", "새해 추천 아이템"]);
  });
});

describe("extractBrandIntro — 브랜드가 쓴 그대로만, 애매하면 review", () => {
  it("소개 칸 다음 DM 원문에서 앞 인사와 시각 줄만 걷는다", () => {
    const p = parseReceivedMd(
      md(`
## 받은 답장 (소개 글)

2026-11-26 오전 10:31 브랜드 소개 글을 받았어요.

## DM 원문

(2026-11-26 오전 10:31)
브랜드 소개도 전달드립니다! 잘 부탁드릴게요 ㅎㅎ

꽃잠은 잠들기 전 꽃을 그리는 작업실입니다. 엽서와 달력을 만듭니다.
`),
    );
    const c = extractBrandIntro(p.sections)!;
    expect(c.text).toBe("꽃잠은 잠들기 전 꽃을 그리는 작업실입니다. 엽서와 달력을 만듭니다.");
    expect(c.status).toBe("use");
    expect(c.removed).toContain("브랜드 소개도 전달드립니다! 잘 부탁드릴게요 ㅎㅎ");
  });

  it("주최 측 소개(## 브랜드 소개)는 브랜드가 보낸 소개가 아니다", () => {
    expect(extractBrandIntro(parseReceivedMd(md("")).sections)).toBeNull();
  });

  it("행사 안내, 연락처, 칸 이름이 섞이면 review(지어 다듬지 않는다)", () => {
    const p = parseReceivedMd(
      md(`
## 받은 답장 (작가·제품 소개)

(2026-12-01 오후 4시쯤)
작가소개: 색연필로 음식을 그립니다. 새해 준비상점에서 만나요. 인스타그램 @kkotjam
`),
    );
    const c = extractBrandIntro(p.sections)!;
    expect(c.status).toBe("review");
    expect(c.reasons.join(" ")).toMatch(/인스타 아이디/);
    expect(c.reasons.join(" ")).toMatch(/이번 행사/);
    expect(c.reasons.join(" ")).toMatch(/칸 이름/);
  });

  it("이미지나 캡처에서 옮겨 적은 글은 review", () => {
    const p = parseReceivedMd(
      md(`
## 받은 답장 (소개 글)

2026-12-01 낮 공식 페이지 소개 캡처(7.jpg). 캡처 속 글:
구슬로 오브제와 달력을 만듭니다.
`),
    );
    expect(extractBrandIntro(p.sections)!.status).toBe("review");
  });

  it("긴 본문 끝 문장(…위로를 전합니다)은 인사로 걷지 않는다", () => {
    const body = "꽃잠은 귀여운 캐릭터와 일러스트로 일상 속 작은 행복과 따뜻한 위로를 전하는 캐릭터 브랜드이고, 평범한 하루에도 소소한 즐거움과 위로를 전합니다.";
    const p = parseReceivedMd(md(`\n## 받은 답장 (소개 글)\n\n(2026-11-25)\n${body}\n`));
    expect(extractBrandIntro(p.sections)!.text).toBe(body);
  });

  it("메모 속 `소개 글: \"…\"`도 후보로 잡되 늘 review", () => {
    const p = parseReceivedMd(md(`\n## 받은 답장 (2026-12-01)\n\n- DM으로 소개 글과 사진. 소개 글: "꽃잠은 꽃을 그리는 팀입니다!"\n`));
    const c = extractBrandIntro(p.sections)!;
    expect(c.text).toBe("꽃잠은 꽃을 그리는 팀입니다!");
    expect(c.status).toBe("review");
  });
});

describe("사진 출처와 허락 근거", () => {
  it("받은 사진은 sent, Roam이 가져온 사진은 fetched", () => {
    expect(photoOrigin(parseReceivedMd(md("\n## 받은 사진\n\n사진 3장")).sections, 3)).toBe("sent");
    expect(photoOrigin(parseReceivedMd(md("\n## 인스타에서 가져온 사진\n\n- 1.jpg")).sections, 1)).toBe("fetched");
    expect(photoOrigin([], 0)).toBe("none");
  });

  it("허락 문장을 브랜드 말에서 찾고, 조건이나 거절을 따로 짚는다", () => {
    const ev = permissionEvidence(
      parseReceivedMd(md("\n## 받은 사진\n\n2026-11-25 사진 3장.\n\n## DM 원문\n\n오 물론이죠! 자유롭게 활용해주세요\n\n## 받은 답장 (거절)\n\n싫어요")).sections,
    );
    expect(ev.quote).toBe("오 물론이죠! 자유롭게 활용해주세요");
    expect(ev.restrictions).toContain("거절 기록이 있어요");
  });
});

describe("splitFolder, organizerNoOfBooth", () => {
  it("폴더 이름에서 인스타 아이디를 뗀다", () => {
    expect(splitFolder("꽃잠 - kkot.jam")).toEqual({ name: "꽃잠", handle: "kkot.jam" });
    expect(splitFolder("포포웨더 · 마음날씨예보소")).toEqual({ name: "포포웨더 · 마음날씨예보소" });
  });
  it("부스 로고와 사진 파일 이름의 주최 측 번호", () => {
    expect(organizerNoOfBooth({ logoUrl: "/booths/newyear-store-2026/logo/NY152.webp" })).toBe(152);
    expect(organizerNoOfBooth({ images: ["/booths/newyear-store-2026/NY66_1.webp"] })).toBe(66);
    expect(organizerNoOfBooth({})).toBeUndefined();
  });
});

const scan = () =>
  scanToManifest({
    exhibitionSlug: "newyear-store-2026",
    bucket: "brand-photos",
    root: "/disk",
    scannedAt: "2026-12-04",
    folders: [
      {
        folder: "꽃잠 - kkotjam",
        md: md(`
## 받은 사진

2026-11-25 사진 2장. 2.jpg는 로고 글 이미지라 카드 사진으로는 못 씀.

## DM 원문

자유롭게 활용해주세요

## 받은 답장 (소개 글)

## DM 원문

꽃잠은 잠들기 전 꽃을 그리는 작은 작업실입니다.
`),
        photos: [
          { file: "1.jpg", sha256: SHA, bytes: 100 },
          { file: "2.jpg", sha256: SHA2, bytes: 100 },
          { file: "3.jpg", sha256: SHA, bytes: 100 },
        ],
        otherFiles: ["소개.pdf"],
      },
    ],
    local: {
      brands: [{ key: "ny-66", name: "꽃잠" }],
      booths: [{ code: "D13", name: "꽃잠", images: ["/booths/newyear-store-2026/NY66_1.webp"] }],
    },
  });

describe("scanToManifest", () => {
  it("brands.v1 키와 부스 코드를 붙이고, 같은 사진과 못 쓰는 사진은 고르지 않는다", () => {
    const m = scan();
    expect(receivedManifestSchema.parse(m)).toBeTruthy();
    const b = m.brands[0];
    expect(b).toMatchObject({ key: "ny-66", brandKey: "brands.v1:newyear-store-2026#ny-66", boothCode: "D13", instagram: "kkotjam", photoOrigin: "sent" });
    expect(b.photos.map((p) => p.use)).toEqual([true, false, false]);
    expect(b.intro).toMatchObject({ text: "꽃잠은 잠들기 전 꽃을 그리는 작은 작업실입니다.", status: "use" });
    expect(b.permission).toMatchObject({ status: "use", quote: "자유롭게 활용해주세요" });
    expect(b.notes.join(" ")).toMatch(/소개.pdf/);
  });
});

// ── 운영과 맞춘 계획 ──
const graph = (): ExhibitorGraph => ({
  exhibitors: [{ id: "ex1", canonicalName: "꽃잠", instagramUrl: "https://www.instagram.com/kkotjam/", brandKeys: ["brands.v1:newyear-store-2026#ny-66"] }],
  participants: [{ id: "pt1", exhibitorId: "ex1", exhibitionId: "e1", displayName: "꽃잠" }],
  assignments: [{ boothId: "b1", participantId: "pt1", role: "primary" }],
  candidates: [],
});
const fieldOf = (field: string, value: unknown, status: ProfileField["status"]): ProfileField => ({
  id: `ex:ex1:${field}`,
  exhibitorId: "ex1",
  participantId: null,
  field,
  value,
  sources: [],
  status,
  verifiedAt: "",
  actor: null,
  createdAt: "",
  updatedAt: "2026-12-01T00:00:00Z",
});
const plan = (over: { manifest?: ReceivedManifest; fields?: ProfileField[]; permissions?: Record<string, { status: "granted" | "sent" | "declined" | "partial"; allowedUse: string[] }>; g?: ExhibitorGraph } = {}) =>
  planReceivedIntake({
    manifest: over.manifest ?? scan(),
    graph: over.g ?? graph(),
    exhibitionId: "e1",
    booths: [{ id: "b1", code: "D13", images: ["/booths/newyear-store-2026/NY66_1.webp"] }],
    fields: over.fields ?? [],
    permissions: over.permissions ?? {},
    disk: new Map([["꽃잠 - kkotjam/1.jpg", { sha256: SHA, bytes: 100 }]]),
    publicUrl: (k) => `https://cdn/${k}`,
    evidenceBase: "/disk",
  })[0];

describe("planReceivedIntake", () => {
  it("부스, 파일 키, 인스타가 같은 브랜드를 가리키면 맞춘다. 빈 칸이면 소개와 사진을 쓰고 허락을 연다", () => {
    const p = plan();
    expect(p.errors).toEqual([]);
    expect(p.exhibitorId).toBe("ex1");
    expect(p.matchedBy.sort()).toEqual(["booth", "brandKey", "instagram"]);
    expect(p.intro).toMatchObject({ action: "write", text: "꽃잠은 잠들기 전 꽃을 그리는 작은 작업실입니다." });
    expect(p.photos.action).toBe("fill");
    expect(p.photos.uploads).toHaveLength(1);
    expect(p.photos.uploads[0].key).toBe(`newyear-store-2026/ex1/${SHA.slice(0, 16)}.jpg`);
    expect(p.permission).toMatchObject({ action: "write", patch: { status: "granted", allowedUse: ["sent-photo"] } });
  });

  it("워커가 쓴 소개(collected)와 주최 측 사진만 든 사진 칸은 바꾼다", () => {
    const p = plan({
      fields: [
        fieldOf("intro", { original: "주최", display: "로미 글이에요.", gate: { ok: true, issues: [] } }, "collected"),
        fieldOf("photos", [{ path: "/booths/newyear-store-2026/NY66_1.webp", scope: "주최 측" }], "collected"),
      ],
    });
    expect(p.intro.action).toBe("write");
    expect(p.intro.expected).toEqual({ status: "collected", updatedAt: "2026-12-01T00:00:00Z" });
    expect(p.photos.action).toBe("replace-organizer");
  });

  it("사람이 고친 소개와 다른 사진 칸은 덮지 않는다(conflict)", () => {
    const p = plan({
      fields: [fieldOf("intro", { original: "x", display: "에디터 글이에요." }, "reviewed"), fieldOf("photos", [{ path: "https://cdn/other.jpg", scope: "s" }], "reviewed")],
    });
    expect(p.intro.action).toBe("conflict");
    expect(p.photos.action).toBe("conflict");
  });

  it("이미 같은 값이면 same(다시 돌려도 아무것도 안 씀)", () => {
    const first = plan();
    const p = plan({
      fields: [
        fieldOf("intro", { original: first.intro.text, display: first.intro.text }, "artist_confirmed"),
        fieldOf("photos", first.photos.value, "reviewed"),
      ],
      permissions: { pt1: { status: "granted", allowedUse: ["sent-photo"] } },
    });
    expect([p.intro.action, p.photos.action, p.permission.action]).toEqual(["same", "same", "same"]);
  });

  it("거절된 허락은 건드리지 않고 사진도 쓰지 않는다", () => {
    const p = plan({ permissions: { pt1: { status: "declined", allowedUse: [] } } });
    expect(p.permission.action).toBe("conflict");
    expect(p.photos.action).toBe("conflict");
  });

  it("사진 허락 범위가 없던 granted는 sent-photo를 더한다(extend)", () => {
    const p = plan({ permissions: { pt1: { status: "granted", allowedUse: ["text"] } } });
    expect(p.permission).toMatchObject({ action: "extend", patch: { allowedUse: ["text", "sent-photo"] } });
  });

  it("review 소개는 쓰지 않고 표시만", () => {
    const m = scan();
    m.brands[0].intro = { ...m.brands[0].intro!, status: "review" };
    expect(plan({ manifest: m }).intro.action).toBe("review");
  });

  it("두 브랜드를 가리키면 멈춘다", () => {
    const g = graph();
    g.exhibitors.push({ id: "ex2", canonicalName: "다른", instagramUrl: "https://www.instagram.com/kkotjam/" });
    g.participants.push({ id: "pt2", exhibitorId: "ex2", exhibitionId: "e1", displayName: "다른" });
    const p = plan({ g });
    expect(p.errors.join(" ")).toMatch(/여럿/);
    expect(p.intro.action).toBe("none");
    expect(p.photos.uploads).toEqual([]);
  });

  it("이름만 같으면 쓰지 않는다(사람이 확인)", () => {
    const m = scan();
    const b = m.brands[0];
    m.brands[0] = { ...b, organizerNo: undefined, brandKey: undefined, boothCode: undefined, instagram: undefined };
    const g = graph();
    g.exhibitors[0] = { id: "ex1", canonicalName: "꽃잠" };
    const p = plan({ manifest: m, g });
    expect(p.exhibitorId).toBeNull();
    expect(p.errors.join(" ")).toMatch(/이름만/);
  });

  it("디스크 해시가 다르면 그 브랜드는 아무것도 쓰지 않는다", () => {
    const m = scan();
    m.brands[0].photos[0] = { ...m.brands[0].photos[0], sha256: SHA2 };
    const p = plan({ manifest: m });
    expect(p.errors.join(" ")).toMatch(/해시/);
    expect(p.intro.action).toBe("none");
  });
});

describe("isOrganizerPhotosField, brandSentSource", () => {
  it("주최 측 사진만 든 collected 칸", () => {
    expect(isOrganizerPhotosField(fieldOf("photos", [{ path: "/booths/x.webp", scope: "s" }], "collected"))).toBe(true);
    expect(isOrganizerPhotosField(fieldOf("photos", [{ path: "https://cdn/x.jpg", scope: "s" }], "collected"))).toBe(false);
    expect(isOrganizerPhotosField(fieldOf("photos", [{ path: "/booths/x.webp", scope: "s" }], "reviewed"))).toBe(false);
  });
  it("출처 문자열은 brand-sent:로 시작한다(intro.ts isBrandSentIntro와 맞물림)", () => {
    expect(brandSentSource("newyear-store-2026", "꽃잠 - kkotjam")).toBe("brand-sent:instagram-dm/newyear-store-2026/꽃잠 - kkotjam/소개.md");
  });
});
