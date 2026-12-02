import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ascToken, buildsSince, missingAscEnv } from "./asc";
import { escapeSlack, formatChamsae, newsTimes, SECTION_MAX, type ChamsaeInput, type MergedPr } from "./format";
import { allowedContentPath, readGithubNews, type GhRun } from "./github";

const pr = (repo: MergedPr["repo"], number: number, over: Partial<MergedPr> = {}): MergedPr => ({
  repo,
  number,
  title: `feat: 일 ${number}`,
  body: null,
  url: `https://github.com/x/${number}`,
  mergedAt: "2026-12-02T03:00:00Z",
  base: "main",
  ...over,
});

const empty = (): ChamsaeInput => ({
  dateLabel: "12월 2일",
  ackLine: null,
  prs: { roam: { ok: true, items: [] }, design: { ok: true, items: [] }, ios: { ok: true, items: [] } },
  decisions: { ok: true, items: [] },
  handoff: { ok: true, items: [] },
  builds: null,
});

describe("소식 틀", () => {
  it("요청 예시 모양: 제목 줄, 확인 줄, 레포 칸, iOS 빌드, 결정", () => {
    const input = empty();
    input.ackLine = "어제 소식: 확인함";
    input.prs.roam = {
      ok: true,
      items: [pr("roam", 251, { title: "feat(slack): 슬랙 봇 다섯 클라이언트와 점검비버 1차", body: "## 무엇\n새 워크스페이스 #어드민에 어드민 현황을 10분마다 보내요" })],
    };
    input.builds = { ok: true, items: [{ id: "b1", version: "1.0.1", build: "7", uploadedAt: "2026-12-02T01:00:00Z" }] };
    input.decisions = { ok: true, items: [{ repo: "roam", path: "docs/decisions/a.md", title: "슬랙 봇 다섯과 점검비버", lead: null, date: "2026-12-02", mergedAt: "2026-12-02T03:00:00Z" }] };
    expect(formatChamsae(input)).toBe(
      [
        "*12월 2일 소식: PR 1건, 결정 1건, iOS 빌드 1건*",
        "어제 소식: 확인함",
        "*웹(Roam)*",
        "- <https://github.com/x/251|#251> 슬랙 봇 다섯 클라이언트와 점검비버 1차: 새 워크스페이스 #어드민에 어드민 현황을 10분마다 보내요",
        "*iOS*",
        "- TestFlight 1.0.1 (7) 올라감",
        "*결정*",
        "- 슬랙 봇 다섯과 점검비버(12/2, 웹)",
      ].join("\n"),
    );
  });

  it("아무 소식이 없으면 보내지 않는다(읽지 못한 칸만 있어도)", () => {
    expect(formatChamsae(empty())).toBeNull();
    const failed = empty();
    failed.prs.roam = { ok: false };
    failed.handoff = { ok: false };
    expect(formatChamsae(failed)).toBeNull();
  });

  it("읽지 못한 칸은 그 칸에 적고, 슬랙 글자는 바꾸고, 많으면 접는다", () => {
    const input = empty();
    input.prs.roam = { ok: false };
    input.prs.design = { ok: true, items: Array.from({ length: SECTION_MAX + 3 }, (_, i) => pr("design", i + 1, { title: `a<b & c ${i}` })) };
    input.builds = { ok: false };
    const text = formatChamsae(input)!;
    expect(text).toContain("*웹(Roam)*\n- 읽지 못했어요");
    expect(text).toContain("a&lt;b &amp; c 0");
    expect(text).toContain("- 그 밖에 3건");
    expect(text).toContain("*iOS*\n- TestFlight 빌드를 읽지 못했어요");
  });

  it("iOS main 머지는 (main)을 붙이고, 인계 현황 줄을 싣는다", () => {
    const input = empty();
    input.prs.ios = { ok: true, items: [pr("ios", 260, { title: "dev를 main으로", base: "main" })] };
    input.handoff = { ok: true, items: ["UI 1 홈: 웹 완료, #255"] };
    const text = formatChamsae(input)!;
    expect(text.split("\n")[0]).toBe("*12월 2일 소식: PR 1건, 인계 현황 1줄*");
    expect(text).toContain("#260> dev를 main으로 (main)");
    expect(text).toContain("*인계 현황*\n- UI 1 홈: 웹 완료, #255");
    expect(text).not.toMatch(/·/);
  });
});

describe("슬랙 글자 바꾸기는 정확히 한 번", () => {
  it("날 글자는 한 번 바꾼다", () => {
    expect(escapeSlack("?가 있으면 &fair=로 붙여요")).toBe("?가 있으면 &amp;fair=로 붙여요");
    expect(escapeSlack("a<b>c")).toBe("a&lt;b&gt;c");
  });

  it("이미 엔티티로 들어온 글자를 두 번 바꾸지 않는다(&amp;amp; 금지)", () => {
    expect(escapeSlack("&amp;fair=")).toBe("&amp;fair=");
    expect(escapeSlack("&lt;b&gt; &quot;x&quot; &#39;y&#39;")).toBe("&lt;b&gt; \"x\" 'y'");
    // 같은 글에 두 번 불러도 같다.
    expect(escapeSlack(escapeSlack("a & b < c"))).toBe("a &amp; b &lt; c");
    // 되돌리기는 한 번만: &amp;lt;는 글자 "&lt;"로 보이므로 그대로 보이게 바꾼다.
    expect(escapeSlack("&amp;lt;")).toBe("&amp;lt;");
  });

  it("PR #252 본문이 소식 줄에서 &amp;fair=로 한 번만 바뀐다", () => {
    const body = "점검비버 첫 dry-run에서 링크가 깨진 것을 고쳐요. 주소에 이미 `?`가 있으면 `&fair=`로 붙여요.";
    const input = empty();
    input.prs.roam = { ok: true, items: [pr("roam", 252, { title: "fix: 물음표 두 개 고치기", body })] };
    const text = formatChamsae(input)!;
    expect(text).toContain("?가 있으면 &amp;fair=로 붙여요.");
    expect(text).not.toContain("&amp;amp;");
    // gh가 엔티티로 준 본문이어도 결과가 같다.
    input.prs.roam = { ok: true, items: [pr("roam", 252, { title: "fix: 물음표 두 개 고치기", body: body.replace("&", "&amp;") })] };
    expect(formatChamsae(input)).toBe(text);
  });
});

describe("제목 날짜에 쓰는 항목 시각", () => {
  it("PR 머지, 결정 문서의 PR 머지, TestFlight 업로드를 모은다(읽지 못한 칸과 인계 현황은 빼고)", () => {
    const input = empty();
    input.prs.roam = { ok: true, items: [pr("roam", 1, { mergedAt: "2026-12-02T03:00:00Z" })] };
    input.prs.design = { ok: false };
    input.decisions = { ok: true, items: [{ repo: "ios", path: "docs/decisions/a.md", title: "a", lead: null, date: "2026-11-20", mergedAt: "2026-12-01T10:00:00Z" }] };
    input.builds = { ok: true, items: [{ id: "b", version: null, build: "3", uploadedAt: "2026-12-02T09:00:00Z" }] };
    input.handoff = { ok: true, items: ["줄"] };
    expect(newsTimes(input).sort()).toEqual(["2026-12-01T10:00:00Z", "2026-12-02T03:00:00Z", "2026-12-02T09:00:00Z"]);
  });
});

describe("GitHub 읽기", () => {
  it("허용한 경로만 연다", () => {
    expect(allowedContentPath("JJongW/Roam", "docs/decisions/2026-12-02_a.md")).toBe(true);
    expect(allowedContentPath("JJongW/Roam-design", "docs/product/handoff.md")).toBe(true);
    expect(allowedContentPath("JJongW/Roam", "docs/product/handoff.md")).toBe(false);
    expect(allowedContentPath("JJongW/Roam-design", "docs/outreach/x.md")).toBe(false);
    expect(allowedContentPath("JJongW/Roam", "docs/decisions/assets/x.md")).toBe(false);
    expect(allowedContentPath("JJongW/Roam", "docs/decisions/../../.env")).toBe(false);
    expect(allowedContentPath("JJongW/Roam", ".env")).toBe(false);
  });

  it("since 뒤 머지만, 이미 보낸 PR과 겹친 결정 문서는 빼고, 실패한 칸은 읽지 못함", async () => {
    const calls: string[][] = [];
    const gh: GhRun = async (args) => {
      calls.push(args);
      const repo = args[args.indexOf("--repo") + 1];
      if (args[0] === "pr" && repo === "JJongW/Roam-design") throw new Error("boom");
      if (args[0] === "pr" && repo === "JJongW/Roam")
        return JSON.stringify([
          { number: 1, title: "a", body: "", url: "u1", mergedAt: "2026-12-01T00:00:00Z", baseRefName: "main", mergeCommit: { oid: "s1" } },
          { number: 2, title: "b", body: "", url: "u2", mergedAt: "2026-12-02T05:00:00Z", baseRefName: "main", mergeCommit: { oid: "s2" } },
          { number: 3, title: "c", body: "", url: "u3", mergedAt: "2026-12-02T06:00:00Z", baseRefName: "main", mergeCommit: { oid: "s3" } },
        ]);
      if (args[0] === "pr") return "[]";
      const path = args.find((a) => a.startsWith("repos/")) ?? "";
      if (path.includes("/pulls/2/files")) return "docs/decisions/2026-12-02_a.md\ndocs/outreach/secret.md\nsrc/x.ts\n";
      if (path.includes("/pulls/3/files")) return "docs/decisions/2026-12-02_a.md\n";
      if (path.includes("/contents/docs/decisions/")) return "# 결정 A\n\n_2026-12-02. 첫 문단이에요._";
      if (path.includes("/commits")) return "";
      throw new Error(`예상 못 한 호출 ${args.join(" ")}`);
    };
    const news = await readGithubNews(gh, "2026-12-02T00:00:00Z", new Set(["roam#3"]), () => {});
    expect(news.prs.roam).toEqual({ ok: true, items: [expect.objectContaining({ number: 2 })] });
    expect(news.prs.design).toEqual({ ok: false });
    expect(news.decisions).toEqual({
      ok: true,
      items: [{ repo: "roam", path: "docs/decisions/2026-12-02_a.md", title: "결정 A", lead: "첫 문단이에요.", date: "2026-12-02", mergedAt: "2026-12-02T05:00:00Z" }],
    });
    expect(news.handoff).toEqual({ ok: true, items: [] });
    expect(news.complete).toBe(false);
    // 결정 문서 내용은 머지 커밋에서 읽는다. outreach 파일은 열지 않는다.
    expect(calls.some((c) => c.some((a) => a.includes("ref=s2")))).toBe(true);
    expect(calls.some((c) => c.some((a) => a.includes("outreach")))).toBe(false);
    // 쓰는 명령은 부르지 않는다.
    expect(calls.every((c) => !c.includes("-X") && !c.includes("--method"))).toBe(true);
  });
});

describe("TestFlight", () => {
  it("env 이름이 비면 건너뛸 이름을 알려 준다", () => {
    expect(missingAscEnv({ ASC_KEY_ID: "k" })).toEqual(["ASC_ISSUER_ID", "ASC_KEY_PATH"]);
  });

  it("since 뒤에 올라간 빌드만, 버전과 번호를 붙인다", () => {
    const res = {
      data: [
        { id: "b8", attributes: { version: "8", uploadedDate: "2026-12-02T10:00:00Z", processingState: "PROCESSING" }, relationships: { preReleaseVersion: { data: { id: "v1" } } } },
        { id: "b7", attributes: { version: "7", uploadedDate: "2026-12-02T01:00:00Z", processingState: "VALID" }, relationships: { preReleaseVersion: { data: { id: "v1" } } } },
        { id: "b6", attributes: { version: "6", uploadedDate: "2026-11-30T01:00:00Z", processingState: "VALID" } },
        { id: "bx", attributes: { version: "9", uploadedDate: "2026-12-02T11:00:00Z", processingState: "FAILED" } },
      ],
      included: [{ id: "v1", type: "preReleaseVersions", attributes: { version: "1.0.1" } }],
    };
    expect(buildsSince(res, "2026-12-01T12:00:00Z").map((b) => `${b.version} (${b.build})`)).toEqual(["1.0.1 (7)", "1.0.1 (8)"]);
  });

  it("ES256 토큰을 만든다", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const token = ascToken({ keyId: "KID", issuerId: "ISS", privateKeyPem: pem, nowSec: 1_000 });
    const [h, p, s] = token.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "KID", typ: "JWT" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toMatchObject({ iss: "ISS", aud: "appstoreconnect-v1", exp: 2_200 });
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
  });
});
