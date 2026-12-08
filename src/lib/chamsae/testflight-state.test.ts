import { describe, expect, it } from "vitest";
import { parseChamsaeState, rememberBuilds, TESTFLIGHT_KEEP } from "./state";
import { stateBuildsToRecord } from "@/lib/ops/chamsae-proxy";

const b = (id: string, at: string) => ({ id, build: id, version: "1.0.1", uploadedAt: at });

// 관리자 개발 진행의 TestFlight 칸(0093): 참새가 상태 파일에 남기고 상시 워커가 DB에 대신 넣는다.
describe("TestFlight 빌드 상태", () => {
  it("새 빌드를 붙이고 최근 것만 둔다(같은 id는 하나)", () => {
    const prev = [b("1", "2026-12-01T00:00:00Z"), b("2", "2026-12-02T00:00:00Z")];
    expect(rememberBuilds(prev, [b("2", "2026-12-02T00:00:00Z"), b("3", "2026-12-03T00:00:00Z")]).map((x) => x.id)).toEqual(["1", "2", "3"]);
    const many = Array.from({ length: 8 }, (_, i) => b(String(i), `2026-12-0${i + 1}T00:00:00Z`));
    expect(rememberBuilds(undefined, many)).toHaveLength(TESTFLIGHT_KEEP);
    expect(rememberBuilds(undefined, many).at(-1)!.id).toBe("7");
  });

  it("상태 파일의 builds를 읽고, 옛 파일(칸 없음)은 빈 배열", () => {
    expect(parseChamsaeState({ version: 1, sent: [] }).builds).toBeUndefined();
    expect(parseChamsaeState({ version: 1, sent: [], builds: [b("9", "2026-12-08T00:00:00Z"), { id: 3 }] }).builds).toEqual([b("9", "2026-12-08T00:00:00Z")]);
  });

  it("상시 워커는 아직 안 넣은 빌드만 고른다", () => {
    const json = JSON.stringify({ version: 1, builds: [b("1", "2026-12-01T00:00:00Z"), b("2", "2026-12-02T00:00:00Z")] });
    expect(stateBuildsToRecord(json, new Set(["1"])).map((x) => x.id)).toEqual(["2"]);
    expect(stateBuildsToRecord("{깨짐", new Set())).toEqual([]);
    expect(stateBuildsToRecord(null, new Set())).toEqual([]);
  });
});
