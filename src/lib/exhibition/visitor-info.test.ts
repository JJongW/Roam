import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  dayOf,
  formatDayLines,
  missingDates,
  normalizeVisitorInfo,
  parseDayLines,
  readVisitorInfo,
  sameVisitorInfo,
  visitorInfoFileSchema,
  visitorInfoSchema,
  type ExhibitionVisitorInfo,
} from "./visitor-info";
import { planVisitorInfo } from "./visitor-info-plan";
import { saveVisitorInfo } from "@/lib/admin/visitor-info";

const info = (over: Partial<ExhibitionVisitorInfo> = {}): ExhibitionVisitorInfo => ({
  timezone: "Asia/Seoul",
  days: [
    { date: "2026-12-17", open: "10:00", close: "18:00", lastEntry: null, closed: false },
    { date: "2026-12-18", open: "10:00", close: "18:00", lastEntry: null, closed: false },
  ],
  admission: "현장 15,000원이에요.",
  reentry: null,
  notes: null,
  sources: [{ url: "https://example.com/info", label: "공식 안내" }],
  checkedAt: "2026-12-10",
  ...over,
});

describe("parseDayLines", () => {
  it("하루, 묶음, 입장 마감, 휴관을 읽는다", () => {
    const r = parseDayLines("12-17~12-18 10:00-18:00\n12-19 9:30-19:00 마감 18:30\n12-20 휴관\n# 메모", "2026-12-17");
    expect(r.errors).toEqual([]);
    expect(r.days).toEqual([
      { date: "2026-12-17", open: "10:00", close: "18:00", lastEntry: null, closed: false },
      { date: "2026-12-18", open: "10:00", close: "18:00", lastEntry: null, closed: false },
      { date: "2026-12-19", open: "09:30", close: "19:00", lastEntry: "18:30", closed: false },
      { date: "2026-12-20", open: null, close: null, lastEntry: null, closed: true },
    ]);
  });

  it("해를 넘기는 행사는 1월을 다음 해로 읽는다", () => {
    const r = parseDayLines("12-31 10:00-18:00\n01-01 11:00-17:00", "2026-12-31");
    expect(r.days.map((d) => d.date)).toEqual(["2026-12-31", "2027-01-01"]);
  });

  it("못 읽는 줄, 거꾸로 된 시각, 같은 날 두 번은 오류로 돌려준다", () => {
    const r = parseDayLines("12-17 열 시부터\n12-18 18:00-10:00\n12-19 10:00-18:00\n12-19 10:00-17:00", "2026-12-17");
    expect(r.errors.map((e) => e.line)).toEqual([1, 2, 4]);
    expect(r.days.map((d) => d.date)).toEqual(["2026-12-19"]);
  });

  it("formatDayLines는 parseDayLines로 되돌아온다", () => {
    const days = parseDayLines("12-17~12-18 10:00-18:00\n12-19~12-20 10:00-19:00 마감 18:30\n12-21 휴관", "2026-12-17").days;
    const text = formatDayLines(days);
    expect(text).toBe("12-17~12-18 10:00-18:00\n12-19~12-20 10:00-19:00 마감 18:30\n12-21 휴관");
    expect(parseDayLines(text, "2026-12-17").days).toEqual(days);
  });
});

describe("visitorInfoSchema 계약", () => {
  it("내용이 있으면 출처가 있어야 한다", () => {
    expect(visitorInfoSchema.safeParse(info({ sources: [] })).success).toBe(false);
  });
  it("휴관인 날에 시각을 적으면 막는다", () => {
    const bad = info({ days: [{ date: "2026-12-17", open: "10:00", close: null, lastEntry: null, closed: true }] });
    expect(visitorInfoSchema.safeParse(bad).success).toBe(false);
  });
  it("입장 마감이 닫는 시각보다 늦으면 막는다", () => {
    const bad = info({ days: [{ date: "2026-12-17", open: "10:00", close: "18:00", lastEntry: "18:30", closed: false }] });
    expect(visitorInfoSchema.safeParse(bad).success).toBe(false);
  });
  it("없는 날은 모름이다(휴관으로 읽지 않는다)", () => {
    expect(dayOf(info(), "2026-12-19")).toBeNull();
    expect(missingDates(info(), "2026-12-17", "2026-12-20")).toEqual(["2026-12-19", "2026-12-20"]);
  });
  it("모양이 어긋난 DB 값은 null(모름)로 읽고, 칸이 없으면 undefined", () => {
    expect(readVisitorInfo(undefined)).toBeUndefined();
    expect(readVisitorInfo(null)).toBeNull();
    expect(readVisitorInfo({ days: "10시부터" })).toBeNull();
    expect(readVisitorInfo(info())).toEqual(info());
  });
  it("다시 들어오기 칸이 생기기 전에 저장된 값은 reentry null(모름)로 읽는다", () => {
    const { reentry: _drop, ...old } = info();
    void _drop;
    expect(readVisitorInfo(old)).toEqual(info({ reentry: null }));
  });
  it("다시 들어오기는 다듬어 실리고, 그것만 있어도 출처가 있어야 한다", () => {
    const only = info({ days: [], admission: null, reentry: " 입장 팔찌를 차고 있으면 다시 들어올 수 있어요. " });
    expect(normalizeVisitorInfo(only)?.reentry).toBe("입장 팔찌를 차고 있으면 다시 들어올 수 있어요.");
    expect(visitorInfoSchema.safeParse({ ...only, sources: [] }).success).toBe(false);
    expect(normalizeVisitorInfo(info({ reentry: "  " }))?.reentry).toBeNull();
  });
  it("내용이 하나도 없으면 null로 다듬는다", () => {
    expect(normalizeVisitorInfo(info({ days: [], admission: " ", notes: null }))).toBeNull();
  });
  it("확인한 날만 다르면 같은 내용으로 본다", () => {
    expect(sameVisitorInfo(info(), info({ checkedAt: "2026-12-11" }))).toBe(true);
    expect(sameVisitorInfo(info(), info({ admission: "무료예요." }))).toBe(false);
  });
});

describe("planVisitorInfo", () => {
  const ex = { id: "exh_a", slug: "fair-a", startDate: "2026-12-17", endDate: "2026-12-20", visitorInfo: null };
  const file = (over: object = {}) => visitorInfoFileSchema.parse({ version: "visitor-info.v1", slug: "fair-a", found: true, visitorInfo: info(), ...over });

  it("새로 넣고, 확인 못 한 날을 알려 준다", () => {
    const [row] = planVisitorInfo([file()], [ex]);
    expect(row.action).toBe("write");
    expect(row.action === "write" && row.missing).toEqual(["2026-12-19", "2026-12-20"]);
  });
  it("못 찾은 파일은 지우지 않고 건너뛴다", () => {
    const [row] = planVisitorInfo([file({ found: false, visitorInfo: null, reasonIfNotFound: "공지 전" })], [{ ...ex, visitorInfo: info() }]);
    expect(row).toEqual({ slug: "fair-a", action: "skip", reason: "못 찾음: 공지 전" });
  });
  it("행사 기간 밖 날짜가 있으면 건너뛴다", () => {
    const [row] = planVisitorInfo([file()], [{ ...ex, startDate: "2026-12-18" }]);
    expect(row.action).toBe("skip");
  });
  it("같으면 쓰지 않는다", () => {
    const [row] = planVisitorInfo([file()], [{ ...ex, visitorInfo: info({ checkedAt: "2026-12-01" }) }]);
    expect(row.action).toBe("same");
  });
  it("운영 DB에 없는 행사는 건너뛴다", () => {
    expect(planVisitorInfo([file()], [])[0].action).toBe("skip");
  });
});

describe("saveVisitorInfo", () => {
  it("바뀌면 change_log에 남기고, 0102 전이면 503", async () => {
    const logs: unknown[] = [];
    const repo = {
      setExhibitionVisitorInfo: async (_id: string, v: ExhibitionVisitorInfo | null) => ({ before: null, after: v }),
      recordChange: async (e: unknown) => void logs.push(e),
    };
    const r = await saveVisitorInfo(repo, { id: "exh_a", info: info(), actor: "admin:x", source: "admin" });
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(logs).toHaveLength(1);

    const notReady = {
      setExhibitionVisitorInfo: async () => {
        const e = new Error("0102 적용 전");
        e.name = "VisitorInfoNotReadyError";
        throw e;
      },
      recordChange: async () => {},
    };
    expect(await saveVisitorInfo(notReady, { id: "x", info: null, actor: null, source: "admin" })).toMatchObject({ ok: false, status: 503 });
  });
});

describe("data/visitor-info 파일", () => {
  const dir = join(process.cwd(), "data/visitor-info");
  const names = readdirSync(dir).filter((f) => f.endsWith(".json"));
  it.each(names)("%s는 계약을 지킨다", (name) => {
    const f = visitorInfoFileSchema.parse(JSON.parse(readFileSync(join(dir, name), "utf8")));
    expect(`${f.slug}.json`).toBe(name);
    const text = [f.visitorInfo?.admission, f.visitorInfo?.reentry, f.visitorInfo?.notes].filter(Boolean).join(" ");
    // 브랜드 규칙: Roam이 쓰는 문구에 "전시"와 가운뎃점을 쓰지 않는다(장소 고유명사는 이 칸에 적지 않는다).
    expect(text).not.toMatch(/전시|·/);
    // 다시 들어오기는 해요체 한 줄이다.
    const reentry = f.visitorInfo?.reentry;
    if (reentry) expect(reentry).toMatch(/요\.$/);
  });
});
