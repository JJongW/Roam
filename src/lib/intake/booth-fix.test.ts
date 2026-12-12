import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { boothFixFileSchema, planBoothFix, summarizeBoothFix, type BoothFixFile, type FixBooth } from "./booth-fix";

const booth = (over: Partial<FixBooth> = {}): FixBooth => ({ id: "b1", code: "FNB", kind: "facility", name: "F&B", company: "F&B", ...over });
const state = (...booths: FixBooth[]) => {
  const m = new Map<string, FixBooth[]>();
  for (const b of booths) m.set(b.code, [...(m.get(b.code) ?? []), b]);
  return { exhibitionId: "exh1", booths: m };
};
const op = { op: "renameFacility" as const, key: "fnb", code: "FNB", from: "F&B", to: "카페" };
const file = (ops: BoothFixFile["ops"] = [op]): BoothFixFile => ({ version: "booth-fix.v1", exhibitionSlug: "fair", ops });

describe("planBoothFix renameFacility", () => {
  it("옛 이름이면 이름과 이름으로 채운 company를 같이 바꾸고, 읽은 값을 compare-and-set 조건으로 넘긴다", () => {
    const [p] = planBoothFix(file(), state(booth()));
    expect(p.action).toBe("write");
    expect(p.write).toEqual({
      kind: "boothName",
      boothId: "b1",
      set: { name: "카페", company: "카페" },
      expected: { name: "F&B", company: "F&B" },
    });
    expect(p.changes.map((c) => c.what)).toEqual(["booth.name", "booth.company"]);
  });

  it("손으로 쓴 company는 두고 이름만 바꾼다", () => {
    const [p] = planBoothFix(file(), state(booth({ company: "부대 공간" })));
    expect(p.write?.set).toEqual({ name: "카페", company: "부대 공간" });
    expect(p.changes).toHaveLength(1);
  });

  it("다시 돌리면 같음, 이름만 바뀌고 company가 남았으면 company만 쓴다", () => {
    expect(planBoothFix(file(), state(booth({ name: "카페", company: "카페" })))[0].action).toBe("same");
    expect(planBoothFix(file(), state(booth({ name: "카페", company: "부대 공간" })))[0].action).toBe("same");
    const [p] = planBoothFix(file(), state(booth({ name: "카페", company: "F&B" })));
    expect(p.action).toBe("write");
    expect(p.changes).toEqual([{ what: "booth.company", from: "F&B", to: "카페" }]);
  });

  it("기대와 다른 이름, 없는 부스, 시설이 아닌 부스, 같은 code 여럿은 충돌", () => {
    expect(planBoothFix(file(), state(booth({ name: "식음료" })))[0].action).toBe("conflict");
    expect(planBoothFix(file(), state())[0].action).toBe("conflict");
    expect(planBoothFix(file(), state(booth({ kind: "exhibitor" })))[0].action).toBe("conflict");
    expect(planBoothFix(file(), state(booth(), booth({ id: "b2" })))[0].action).toBe("conflict");
  });

  it("요약은 판정별로 센다", () => {
    const plans = planBoothFix(file([op, { ...op, key: "x", code: "NONE" }]), state(booth()));
    expect(summarizeBoothFix(plans)).toEqual({ write: 1, same: 0, conflict: 1 });
  });
});

describe("data/booth-fixes", () => {
  it("모든 파일이 booth-fix.v1 계약을 지킨다", () => {
    const dir = "data/booth-fixes";
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) boothFixFileSchema.parse(JSON.parse(readFileSync(`${dir}/${f}`, "utf8")));
  });
});
