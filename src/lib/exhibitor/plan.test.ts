import { describe, expect, it } from "vitest";
import { candidateKeys, planExhibitorLinks, type PlanBooth } from "./plan";
import { identityKeys } from "./identity";

const b = (over: Partial<PlanBooth> & { id: string; exhibitionId: string; name: string }): PlanBooth => ({
  kind: "exhibitor",
  ...over,
});

describe("planExhibitorLinks — 백필", () => {
  it("인스타가 같으면 다른 회차여도 한 참가사로 묶고, 회차마다 표기 이름을 따로 둔다", () => {
    const plan = planExhibitorLinks({
      booths: [
        b({ id: "b1", exhibitionId: "mlm", name: "프리미엄 남아공 수제 육포", instagramUrl: "https://www.instagram.com/vlees_biltong" }),
        b({ id: "b2", exhibitionId: "siwse", name: "블리스", instagramUrl: "https://instagram.com/vlees_biltong/" }),
      ],
    });
    expect(plan.exhibitors).toHaveLength(1);
    expect(plan.participants.map((p) => [p.exhibitionId, p.displayName]).sort()).toEqual([
      ["mlm", "프리미엄 남아공 수제 육포"],
      ["siwse", "블리스"],
    ]);
    expect(plan.assignments).toHaveLength(2);
    expect(plan.candidates).toEqual([]);
  });

  it("도메인 끝이 달라도(.com ↔ .co.kr) 같은 참가사다", () => {
    const plan = planExhibitorLinks({
      booths: [
        b({ id: "b1", exhibitionId: "a", name: "국순당여주명주", websiteUrl: "https://www.ksdyeoju.com" }),
        b({ id: "b2", exhibitionId: "b", name: "(농)국순당여주명주㈜", websiteUrl: "https://ksdyeoju.co.kr" }),
      ],
    });
    expect(plan.exhibitors).toHaveLength(1);
  });

  it("같은 회차의 두 부스가 같은 브랜드면 참가 사실은 하나, 배정은 둘이다", () => {
    const plan = planExhibitorLinks({
      booths: [
        b({ id: "b1", exhibitionId: "siwse", name: "꼬마루 육포", instagramUrl: "https://www.instagram.com/kkomaroo" }),
        b({ id: "b2", exhibitionId: "siwse", name: "꼬마루 육전", instagramUrl: "https://www.instagram.com/kkomaroo" }),
      ],
    });
    expect(plan.participants).toHaveLength(1);
    expect(plan.assignments.map((a) => a.boothId).sort()).toEqual(["b1", "b2"]);
  });

  // 0040 원칙: 이름이 같아도 다른 법인일 수 있다 — 자동 병합하지 않는다.
  it("이름만 같으면 따로 두고 연결 후보를 남긴다", () => {
    const plan = planExhibitorLinks({
      booths: [
        b({ id: "b1", exhibitionId: "mlm", name: "메멜트" }),
        b({ id: "b2", exhibitionId: "siwse", name: "메멜트" }),
      ],
    });
    expect(plan.exhibitors).toHaveLength(2);
    expect(plan.candidates).toHaveLength(1);
    expect(plan.candidates[0].reason).toContain("메멜트");
  });

  it("플랫폼 주소는 계정으로 본다 — 스마트스토어가 같다고 같은 브랜드가 아니다", () => {
    const plan = planExhibitorLinks({
      booths: [
        b({ id: "b1", exhibitionId: "a", name: "가", websiteUrl: "https://smartstore.naver.com/aaa" }),
        b({ id: "b2", exhibitionId: "b", name: "나", websiteUrl: "https://smartstore.naver.com/bbb" }),
      ],
    });
    expect(plan.exhibitors).toHaveLength(2);
  });

  it("시설은 참가사가 없다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "f1", exhibitionId: "a", name: "서비스센터", kind: "facility" })],
    });
    expect(plan.exhibitors).toEqual([]);
  });
});

describe("planExhibitorLinks — 재실행·인입", () => {
  it("이미 배정된 부스는 건드리지 않는다(멱등)", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "a", name: "메멜트", instagramUrl: "https://instagram.com/memelt" })],
      assignedBoothIds: new Set(["b1"]),
      exhibitors: [{ id: "ex1", keys: ["instagram.com/memelt"], names: ["메멜트"] }],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.assignments).toEqual([]);
    expect(plan.candidates).toEqual([]);
  });

  it("새 회차의 부스가 기존 참가사의 인스타와 같으면 기존 참가사에 붙인다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b9", exhibitionId: "new", name: "메멜트 MEMELT", instagramUrl: "https://instagram.com/memelt" })],
      exhibitors: [{ id: "ex1", keys: ["instagram.com/memelt"], names: ["메멜트"] }],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.participants).toEqual([
      expect.objectContaining({ exhibitorRef: { existing: "ex1" }, exhibitionId: "new", displayName: "메멜트 MEMELT" }),
    ]);
  });

  it("기존 참가사와 이름만 같으면 새 참가사 + 후보, 이미 판단한 후보는 다시 안 낸다", () => {
    const input = {
      booths: [b({ id: "b9", exhibitionId: "new", name: "메멜트" })],
      exhibitors: [{ id: "ex1", keys: [], names: ["메멜트"] }],
    };
    expect(planExhibitorLinks(input).candidates).toEqual([
      expect.objectContaining({ boothId: "b9", target: { existing: "ex1" } }),
    ]);
    expect(
      planExhibitorLinks({ ...input, decidedCandidates: new Set(["b9|ex1"]) }).candidates,
    ).toEqual([]);
  });
});

describe("planExhibitorLinks — 브랜드 먼저 들어온 참가 사실에 부스 잇기", () => {
  const open = (
    over: Partial<{ id: string; exhibitorId: string; exhibitionId: string; displayName: string; aliases: string[]; hasBooth: boolean }> = {},
  ) => ({ id: "pt1", exhibitorId: "exA", exhibitionId: "ny", displayName: "하치공방", hasBooth: false, ...over });
  const exA = { id: "exA", keys: [], names: ["하치공방"] };

  it("같은 행사에 부스 없는 참가 사실과 이름이 같으면 그 참가 사실에 배정한다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "ny", name: "하치공방" })],
      exhibitors: [exA],
      participants: [open()],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.participants).toEqual([]);
    expect(plan.assignments).toEqual([{ boothId: "b1", participantRef: { existing: "pt1" }, role: "primary" }]);
    expect(plan.candidates).toEqual([]);
  });

  it("띄어쓰기와 법인 표기만 다른 이름, 다른 이름(aliases)도 맞춘다", () => {
    const plan = planExhibitorLinks({
      booths: [
        b({ id: "b1", exhibitionId: "ny", name: "(주)하치 스튜디오" }),
        b({ id: "b2", exhibitionId: "ny", name: "HACHI" }),
      ],
      exhibitors: [exA],
      participants: [open({ displayName: "하치스튜디오", aliases: ["HACHI"] })],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.assignments.map((a) => a.participantRef)).toEqual([{ existing: "pt1" }, { existing: "pt1" }]);
  });

  it("이미 부스가 있는 참가 사실에는 이름으로 잇지 않는다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "ny", name: "하치공방" })],
      exhibitors: [exA],
      participants: [open({ hasBooth: true })],
    });
    expect(plan.exhibitors).toHaveLength(1);
    expect(plan.candidates).toHaveLength(1); // 이름만 같은 기존 참가사 → 사람이 본다
  });

  it("다른 행사의 참가 사실과 이름만 같으면 지금처럼 후보로만 남긴다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "moongu", name: "하치공방" })],
      exhibitors: [exA],
      participants: [open()],
    });
    expect(plan.exhibitors).toHaveLength(1);
    expect(plan.assignments[0].participantRef).toEqual({ new: expect.any(String) });
    expect(plan.candidates).toEqual([
      { participantRef: plan.assignments[0].participantRef, boothId: "b1", target: { existing: "exA" }, reason: '이름이 같아요: "하치공방"' },
    ]);
  });

  it("같은 행사에 같은 이름의 부스 없는 브랜드가 둘이면 고르지 않는다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "ny", name: "하치공방" })],
      exhibitors: [exA, { id: "exB", keys: [], names: ["하치공방"] }],
      participants: [open(), open({ id: "pt2", exhibitorId: "exB" })],
    });
    expect(plan.exhibitors).toHaveLength(1);
    expect(plan.candidates.length).toBeGreaterThan(0);
  });

  it("같은 이름 브랜드 둘 중 하나가 인스타로 제 부스를 찾았으면 남은 이름 부스는 다른 쪽에 붙는다", () => {
    // 서울일러스트레이션페어 V.22 "결": K46은 인스타가 있고 F14는 이름뿐이다.
    const ig = "https://www.instagram.com/dawnitive.wave";
    const exB = { id: "exB", keys: identityKeys({ instagramUrl: ig }), names: ["결"] };
    const plan = planExhibitorLinks({
      booths: [b({ id: "f14", exhibitionId: "ny", name: "결" }), b({ id: "k46", exhibitionId: "ny", name: "결", instagramUrl: ig })],
      exhibitors: [{ id: "exA", keys: [], names: ["결"] }, exB],
      participants: [open({ displayName: "결" }), open({ id: "pt2", exhibitorId: "exB", displayName: "결" })],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.participants).toEqual([]);
    expect(plan.assignments).toEqual(
      expect.arrayContaining([
        { boothId: "f14", participantRef: { existing: "pt1" }, role: "primary" },
        { boothId: "k46", participantRef: { existing: "pt2" }, role: "primary" },
      ]),
    );
  });

  it("같은 이름 브랜드 둘은 부스 별칭(영문 간판 이름)이 참가 사실 별칭과 맞는 쪽에 붙는다", () => {
    // 서울일러스트레이션페어 V.22 "이륙": K36 인스타가 운영 브랜드 키에 없어(이름 일치로 id를 적은 브랜드) 둘 다 이름으로만 온다.
    const plan = planExhibitorLinks({
      booths: [
        b({ id: "k36", exhibitionId: "ny", name: "이륙", aliases: ["iryuk"], instagramUrl: "https://www.instagram.com/iryuk_" }),
        b({ id: "l15", exhibitionId: "ny", name: "이륙", aliases: ["twolyug"] }),
      ],
      exhibitors: [
        { id: "exA", keys: [], names: ["이륙"] },
        { id: "exB", keys: [], names: ["이륙"] },
      ],
      participants: [
        open({ displayName: "이륙", aliases: ["iryuk"] }),
        open({ id: "pt2", exhibitorId: "exB", displayName: "이륙", aliases: ["twolyug"] }),
      ],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.assignments).toEqual([
      { boothId: "k36", participantRef: { existing: "pt1" }, role: "primary" },
      { boothId: "l15", participantRef: { existing: "pt2" }, role: "primary" },
    ]);
  });

  it("한 브랜드의 두 부스(하나는 인스타, 하나는 이름뿐)는 그대로 같은 브랜드에 붙는다", () => {
    const ig = "https://www.instagram.com/hachi";
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "ny", name: "하치공방" }), b({ id: "b2", exhibitionId: "ny", name: "하치공방 2", instagramUrl: ig })],
      exhibitors: [{ ...exA, keys: identityKeys({ instagramUrl: ig }) }],
      participants: [open()],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.assignments.map((a) => a.participantRef)).toEqual([{ existing: "pt1" }, { existing: "pt1" }]);
  });

  it("이름으로 이은 뒤에도 다른 행사의 동명 참가사는 후보로 낸다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "ny", name: "하치공방" })],
      exhibitors: [exA, { id: "exOld", keys: [], names: ["하치공방"] }],
      participants: [open(), { id: "ptOld", exhibitorId: "exOld", exhibitionId: "moongu", displayName: "하치공방", hasBooth: true }],
    });
    expect(plan.assignments).toEqual([{ boothId: "b1", participantRef: { existing: "pt1" }, role: "primary" }]);
    expect(plan.candidates).toEqual([
      { participantRef: { existing: "pt1" }, boothId: "b1", target: { existing: "exOld" }, reason: '이름이 같아요: "하치공방"' },
    ]);
  });

  it("브랜드 먼저 인입이 이미 그 참가로 낸 후보(출전 열쇠)는 부스가 들어와도 다시 안 낸다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "ny", name: "하치공방" })],
      exhibitors: [exA, { id: "exOld", keys: [], names: ["하치공방"] }],
      participants: [open(), { id: "ptOld", exhibitorId: "exOld", exhibitionId: "moongu", displayName: "하치공방", hasBooth: true }],
      decidedCandidates: candidateKeys([{ boothId: null, participantId: "pt1", exhibitorId: "exOld" }]),
    });
    expect(plan.assignments).toEqual([{ boothId: "b1", participantRef: { existing: "pt1" }, role: "primary" }]);
    expect(plan.candidates).toEqual([]);
  });

  // SDF 2026 E-27: 부스 이름 "진주도원", 별칭 "진주 복숭아주" = 부스 없는 참가 사실(sdf-20325).
  const jinju = { id: "exJinju", keys: [], names: ["진주 복숭아주"] };
  const jinjuOpen = open({ id: "ptJinju", exhibitorId: "exJinju", exhibitionId: "sdf", displayName: "진주 복숭아주" });

  it("부스 이름이 안 맞아도 별칭이 부스 없는 참가 사실과 같으면 그 참가 사실에 배정한다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "e27", exhibitionId: "sdf", name: "진주도원", aliases: ["진주 복숭아주"] })],
      exhibitors: [jinju],
      participants: [jinjuOpen],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.participants).toEqual([]);
    expect(plan.assignments).toEqual([{ boothId: "e27", participantRef: { existing: "ptJinju" }, role: "primary" }]);
  });

  it("별칭이 띄어쓰기만 달라도(nameKey) 잇는다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "e27", exhibitionId: "sdf", name: "진주도원", aliases: ["진주복숭아주"] })],
      exhibitors: [jinju],
      participants: [jinjuOpen],
    });
    expect(plan.assignments[0].participantRef).toEqual({ existing: "ptJinju" });
  });

  it("부스 이름이 맞으면 별칭보다 이름이 먼저다(별칭엔 공동입점 브랜드도 있다)", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "ny", name: "하치공방", aliases: ["진주 복숭아주"] })],
      exhibitors: [exA, jinju],
      participants: [open(), open({ id: "ptJinju", exhibitorId: "exJinju", displayName: "진주 복숭아주" })],
    });
    expect(plan.assignments).toEqual([{ boothId: "b1", participantRef: { existing: "pt1" }, role: "primary" }]);
  });

  it("한 부스의 별칭들이 서로 다른 두 브랜드에 맞으면 고르지 않는다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "e27", exhibitionId: "sdf", name: "진주도원", aliases: ["진주 복숭아주", "하치공방"] })],
      exhibitors: [jinju, exA],
      participants: [jinjuOpen, open({ exhibitionId: "sdf" })],
    });
    expect(plan.exhibitors).toHaveLength(1);
    expect(plan.assignments[0].participantRef).toEqual({ new: expect.any(String) });
  });

  it("한 묶음의 부스들이 이름과 별칭으로 서로 다른 브랜드에 맞으면 고르지 않는다", () => {
    const ig = "https://instagram.com/jinju_dowon";
    const plan = planExhibitorLinks({
      booths: [
        b({ id: "e27", exhibitionId: "sdf", name: "진주도원", aliases: ["진주 복숭아주"], instagramUrl: ig }),
        b({ id: "b1", exhibitionId: "ny", name: "하치공방", instagramUrl: ig }),
      ],
      exhibitors: [jinju, exA],
      participants: [jinjuOpen, open()],
    });
    expect(plan.exhibitors).toHaveLength(1);
    expect(plan.assignments.every((a) => "new" in a.participantRef)).toBe(true);
  });

  it("별칭이 다른 행사의 참가 사실과만 같으면 잇지 않는다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "e27", exhibitionId: "sdf", name: "진주도원", aliases: ["진주 복숭아주"] })],
      exhibitors: [jinju],
      participants: [{ ...jinjuOpen, exhibitionId: "other" }],
    });
    expect(plan.exhibitors).toHaveLength(1);
    expect(plan.assignments[0].participantRef).toEqual({ new: expect.any(String) });
  });

  it("인스타가 맞으면 이름보다 인스타가 먼저다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "ny", name: "하치공방", instagramUrl: "https://instagram.com/other" })],
      exhibitors: [exA, { id: "exB", keys: ["instagram.com/other"], names: ["다른 곳"] }],
      participants: [open()],
    });
    expect(plan.participants).toEqual([
      { key: "ex:exB|ny", exhibitorRef: { existing: "exB" }, exhibitionId: "ny", displayName: "하치공방" },
    ]);
  });
});

// 2026-12-16 V.22 L28 "백상아": 인스타는 백상아에, 공용 주소 "cara.app"은 빠뻬뜨히 아뜰리에에 맞았다.
// 예전엔 기존 브랜드 둘이 한 묶음이 되어 그중 하나(빠뻬뜨히 아뜰리에)를 말없이 골랐다.
describe("planExhibitorLinks — 인스타·도메인이 기존 브랜드 여러 곳에 맞을 때", () => {
  const baek = { id: "exBaek", keys: ["instagram.com/baek_sanga", "x.com/baek_sanga"], names: ["백상아"] };
  const papeterie = { id: "exPap", keys: ["instagram.com/papeterie.atelier", "shared-host"], names: ["빠뻬뜨히 아뜰리에"] };
  const booth = b({
    id: "L28",
    exhibitionId: "v22",
    name: "백상아",
    instagramUrl: "https://www.instagram.com/baek_sanga",
    websiteUrl: "https://shared-host.com",
  });

  it("같은 행사의 부스 없는 참가가 이름으로 그중 한 곳을 가리키면 그 참가에 배정한다", () => {
    const plan = planExhibitorLinks({
      booths: [booth],
      exhibitors: [papeterie, baek],
      participants: [{ id: "ptBaek", exhibitorId: "exBaek", exhibitionId: "v22", displayName: "백상아", hasBooth: false }],
    });
    expect(plan.exhibitors).toEqual([]);
    expect(plan.participants).toEqual([]);
    expect(plan.assignments).toEqual([{ boothId: "L28", participantRef: { existing: "ptBaek" }, role: "primary" }]);
    expect(plan.candidates.filter((c) => "existing" in c.target && c.target.existing === "exPap")).toEqual([]);
  });

  it("이름으로도 못 가르면 새 브랜드를 만들고 맞은 곳마다 후보를 낸다", () => {
    const plan = planExhibitorLinks({ booths: [{ ...booth, name: "Baek" }], exhibitors: [papeterie, baek] });
    expect(plan.exhibitors).toHaveLength(1);
    expect(plan.participants[0].exhibitorRef).toEqual({ new: plan.exhibitors[0].key });
    const targets = plan.candidates.map((c) => ("existing" in c.target ? c.target.existing : "")).sort();
    expect(targets).toEqual(["exBaek", "exPap"]);
    expect(plan.candidates.every((c) => c.boothId === "L28")).toBe(true);
  });

  it("이미 판단한 짝은 다시 내지 않는다", () => {
    const plan = planExhibitorLinks({
      booths: [{ ...booth, name: "Baek" }],
      exhibitors: [papeterie, baek],
      decidedCandidates: new Set(["L28|exPap"]),
    });
    expect(plan.candidates.map((c) => c.target)).toEqual([{ existing: "exBaek" }]);
  });

  it("기존 브랜드끼리 키를 나눠 가져도 부스는 제 키가 맞은 브랜드에만 붙는다", () => {
    const plan = planExhibitorLinks({
      booths: [b({ id: "b1", exhibitionId: "v22", name: "백상아", instagramUrl: "https://instagram.com/baek_sanga" })],
      exhibitors: [{ ...baek, keys: [...baek.keys, "shared-host"] }, papeterie],
    });
    expect(plan.participants).toEqual([
      { key: "ex:exBaek|v22", exhibitorRef: { existing: "exBaek" }, exhibitionId: "v22", displayName: "백상아" },
    ]);
    expect(plan.candidates).toEqual([]);
  });
});
