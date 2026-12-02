import { describe, expect, it } from "vitest";
import { cleanTitle, clip, decisionHead, prSummary, SUMMARY_MAX } from "./body";

describe("PR 제목", () => {
  it("관례 접두어만 뗀다", () => {
    expect(cleanTitle("feat(slack): 달력토끼 박람회 일정과 할 일 1차")).toBe("달력토끼 박람회 일정과 할 일 1차");
    expect(cleanTitle("fix!: 링크 고치기")).toBe("링크 고치기");
    expect(cleanTitle("UI 26: 다녀온 칸")).toBe("UI 26: 다녀온 칸");
  });
});

describe("PR 본문 정리", () => {
  it("요약 칸의 첫 문단에서 문장 한두 개", () => {
    const body = [
      "## 무엇",
      "달력토끼(#일정) 1차예요. 2026-12-02 Ted 결정 그대로예요. 세 번째 문장은 빠져요.",
      "",
      "- 할 일 표",
    ].join("\n");
    expect(prSummary(body)).toBe("달력토끼(#일정) 1차예요. 2026-12-02 Ted 결정 그대로예요.");
  });

  it("코드 블록, 체크리스트, Generated 줄, 멘션, 주소를 걷어낸다", () => {
    const body = [
      "```ts",
      "const secret = 1;",
      "```",
      "- [x] tsc 통과",
      "@JJongW 봐 주세요 https://example.com 지도 카메라를 그대로 둬요.",
      "",
      "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
    ].join("\n");
    const out = prSummary(body)!;
    expect(out).toBe("봐 주세요 지도 카메라를 그대로 둬요.");
    expect(out).not.toMatch(/secret|@|https|Generated|tsc/);
  });

  it("경로 나열 줄과 인라인 경로는 빼고, 경로 아닌 인라인 코드는 글자로 남긴다", () => {
    const body = [
      "- `src/lib/slack/client.ts`",
      "- worker/chamsae.ts, worker/launchd/chamsae.sh",
      "",
      "`ops_task` 표를 더하고 (`supabase/migrations/0079_ops_task.sql`) 어드민에서 고쳐요.",
    ].join("\n");
    expect(prSummary(body)).toBe("ops_task 표를 더하고 어드민에서 고쳐요.");
  });

  it("목록 문단이면 첫 항목 둘", () => {
    expect(prSummary("## Summary\n- 첫째 일이에요\n- 둘째 일이에요\n- 셋째")).toBe("첫째 일이에요, 둘째 일이에요");
  });

  it("마크다운 이스케이프와 가운뎃점을 정리한다", () => {
    expect(prSummary("\\`map-rule\\` 규칙을 켜요. 웹·iOS 같이요.")).toBe("map-rule 규칙을 켜요. 웹, iOS 같이요.");
  });

  it("너무 길면 자르고 말줄임", () => {
    const out = prSummary("가".repeat(300))!;
    expect(out.length).toBe(SUMMARY_MAX);
    expect(out.endsWith("…")).toBe(true);
  });

  it("쓸 말이 없거나 제목을 되풀이하면 null", () => {
    expect(prSummary(null)).toBeNull();
    expect(prSummary("```\nx\n```\n- [ ] 확인")).toBeNull();
    expect(prSummary("빌드 번호 7", "chore: 빌드 번호 7")).toBeNull();
  });

  it("버전 번호의 점에서 문장을 가르지 않는다", () => {
    expect(clip("1.0.1 (7)을 올렸어요. 다음은 8이에요. 끝.")).toBe("1.0.1 (7)을 올렸어요. 다음은 8이에요.");
  });
});

describe("결정 문서 머리", () => {
  it("첫 # 줄과 첫 문단 한 줄, 기울임과 앞 날짜는 뗀다", () => {
    const md = "# 달력토끼: 박람회 일정과 할 일\n\n_2026-12-02. 슬랙 봇 다섯 중 달력토끼의 1차예요._\n\n## 결정\n- 할 것";
    expect(decisionHead(md)).toEqual({ title: "달력토끼: 박람회 일정과 할 일", lead: "슬랙 봇 다섯 중 달력토끼의 1차예요." });
  });

  it("제목 끝 날짜와 쉼표 자국을 뗀다", () => {
    const md = "# 지도 다녀온 칸 (2026-11-27)\n\n_2026-11-27, Ted 결정._";
    expect(decisionHead(md)).toEqual({ title: "지도 다녀온 칸", lead: "Ted 결정." });
  });
});
