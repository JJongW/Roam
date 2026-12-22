import { describe, expect, it, vi } from "vitest";
import { countHashtags, isJpeg, prepareCarousel, publishCarousel, validateCarousel } from "./publish";
import { NO_APPROVAL_WARNING, REQUIRE_APPROVAL, runPublishCli, sha256Hex, toSlug, type CliDeps } from "./publish-cli";
import { slidesBundleSha256 } from "@/lib/card-news/bundle";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/** Graph API 목. 경로·메서드별 응답을 순서대로 돌려주고 호출을 기록한다. */
function graph(statuses: string[] = ["FINISHED"]) {
  const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
  let n = 0;
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace(/^https:\/\/graph\.instagram\.com\/v[\d.]+\//, "");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? "GET", path, body });
    let json: Record<string, unknown>;
    if (path.endsWith("/media_publish")) json = { id: "MEDIA1" };
    else if (path.endsWith("/media")) json = { id: body?.media_type === "CAROUSEL" ? "CAROUSEL1" : `ITEM${++n}` };
    else if (path.includes("fields=status_code")) json = { status_code: statuses.shift() ?? "FINISHED" };
    else if (path.includes("fields=permalink")) json = { permalink: "https://www.instagram.com/p/abc/", timestamp: "2026-12-14T03:00:12+0000" };
    else json = {};
    return new Response(JSON.stringify(json), { status: 200 });
  });
  return { calls, fetchMock };
}

const cfg = (f: typeof fetch) => ({ token: "t", igUserId: "me", fetch: f, sleep: async () => {}, pollIntervalMs: 1000, timeoutMs: 3000 });

describe("validateCarousel", () => {
  it("장 수·캡션 길이·해시태그 수를 검사한다", () => {
    expect(validateCarousel({ imageCount: 9, caption: "안녕 #a #b" })).toEqual([]);
    expect(validateCarousel({ imageCount: 1, caption: "" })[0]).toContain("2~10장");
    expect(validateCarousel({ imageCount: 11, caption: "" })[0]).toContain("2~10장");
    expect(validateCarousel({ imageCount: 2, caption: "가".repeat(2201) })[0]).toContain("2201자");
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(validateCarousel({ imageCount: 2, caption: tags })[0]).toContain("31개");
  });
  it("해시태그와 JPEG를 센다", () => {
    expect(countHashtags("#디자인 #DDP 글 #x#y")).toBe(4);
    expect(isJpeg(JPEG)).toBe(true);
    expect(isJpeg(PNG)).toBe(false);
  });
});

describe("publishCarousel", () => {
  it("장별 컨테이너 → 캐러셀 → 상태 확인 → 게시 순으로 부른다", async () => {
    const { calls, fetchMock } = graph(["IN_PROGRESS", "FINISHED"]);
    const res = await publishCarousel({ imageUrls: ["u1", "u2"], caption: "캡션", locationId: "L1" }, cfg(fetchMock as unknown as typeof fetch));
    expect(res).toEqual({ mediaId: "MEDIA1", permalink: "https://www.instagram.com/p/abc/", timestamp: "2026-12-14T03:00:12+0000" });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST me/media",
      "POST me/media",
      "POST me/media",
      "GET CAROUSEL1?fields=status_code",
      "GET CAROUSEL1?fields=status_code",
      "POST me/media_publish",
      "GET MEDIA1?fields=permalink,timestamp",
    ]);
    expect(calls[0].body).toEqual({ image_url: "u1", is_carousel_item: true });
    expect(calls[2].body).toEqual({ media_type: "CAROUSEL", children: "ITEM1,ITEM2", caption: "캡션", location_id: "L1" });
    expect(calls[5].body).toEqual({ creation_id: "CAROUSEL1" });
    // 토큰은 헤더로만 간다(URL에 싣지 않는다).
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t");
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("access_token");
  });

  it("컨테이너가 ERROR면 게시하지 않고 멈춘다", async () => {
    const { calls, fetchMock } = graph(["ERROR"]);
    await expect(publishCarousel({ imageUrls: ["u1", "u2"], caption: "" }, cfg(fetchMock as unknown as typeof fetch))).rejects.toThrow("ERROR");
    expect(calls.some((c) => c.path.endsWith("media_publish"))).toBe(false);
  });

  it("준비가 상한을 넘기면 멈춘다", async () => {
    const { fetchMock } = graph(Array(10).fill("IN_PROGRESS"));
    await expect(publishCarousel({ imageUrls: ["u1", "u2"], caption: "" }, cfg(fetchMock as unknown as typeof fetch))).rejects.toThrow("3초");
  });

  it("API 오류 메시지를 그대로 올린다", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { message: "권한 없음", code: 10 } }), { status: 403 }));
    await expect(publishCarousel({ imageUrls: ["u1", "u2"], caption: "" }, cfg(f as unknown as typeof fetch))).rejects.toThrow("Instagram API 403: 권한 없음 (code 10)");
  });

  it("prepareCarousel은 FINISHED까지만 가고 게시하지 않는다", async () => {
    const { calls, fetchMock } = graph(["IN_PROGRESS", "FINISHED"]);
    const res = await prepareCarousel({ imageUrls: ["u1", "u2"], caption: "캡션" }, cfg(fetchMock as unknown as typeof fetch));
    expect(res).toEqual({ creationId: "CAROUSEL1", itemCount: 2 });
    expect(calls.some((c) => c.path.endsWith("media_publish"))).toBe(false);
  });

  it("검사에 걸리면 API를 부르지 않는다", async () => {
    const { fetchMock } = graph();
    await expect(publishCarousel({ imageUrls: ["u1"], caption: "" }, cfg(fetchMock as unknown as typeof fetch))).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const EP = "newyear-store-2026:6";
const CAPTION = "캡션 #DDP";
/** 관리자에서 이 폴더 그대로 승인한 편(장은 파일 이름순, 캡션은 끝 공백을 뗀 글). */
function approvedEpisode(files: Record<string, Uint8Array>, over: { slideSha256?: string[]; captionSha256?: string } = {}) {
  const names = Object.keys(files).filter((n) => /\.(jpe?g|png|webp)$/i.test(n)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return {
    check: vi.fn(async (ref: string) =>
      ref === EP ? ({ ok: true, label: "6편 새해 도서전 2" } as const) : ({ ok: false, reason: "없어요" } as const),
    ),
    markPosted: vi.fn(async () => ({ ok: true, line: "6편을 올림으로 표시했어요" }) as const),
    approved: vi.fn(async () => ({
      ok: true as const,
      slideSha256: over.slideSha256 ?? names.map((n) => sha256Hex(files[n])),
      captionSha256: over.captionSha256 ?? sha256Hex(CAPTION),
    })),
  };
}

function cliDeps(files: Record<string, Uint8Array>, over: Partial<CliDeps> = {}, texts: Record<string, string> = {}) {
  const lines: string[] = [];
  const deps = {
    listDir: vi.fn(async () => Object.keys(files)),
    readFile: vi.fn(async (p: string) => files[p.split("/").pop()!]),
    readText: vi.fn(async (p: string) => (p.endsWith(".json") ? (texts[p] ?? "") : "캡션 #DDP\n")),
    upload: vi.fn(async (key: string) => `https://cdn/${key}`),
    publish: vi.fn(async () => ({ mediaId: "M", permalink: "https://www.instagram.com/p/x/" })),
    prepare: vi.fn(async () => ({ creationId: "C1", itemCount: 2 })),
    confirm: vi.fn(async () => true),
    out: (l: string) => lines.push(l),
    today: () => "2026-10-14",
    checkPermissions: vi.fn(async () => [] as string[]),
    episode: approvedEpisode(files),
    ...over,
  } satisfies CliDeps;
  return { deps, lines };
}

describe("runPublishCli", () => {
  const two = { "02.jpg": JPEG, "01.jpg": JPEG, "notes.txt": JPEG };

  it("기본은 드라이런 — 업로드도 게시도 하지 않는다", async () => {
    const { deps, lines } = cliDeps(two);
    expect(await runPublishCli(["--dir", "out/08", "--caption", "c.txt", "--no-brands"], deps)).toBe(0);
    expect(deps.upload).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("드라이런");
    // 이미지 아닌 파일은 빼고 이름순으로 센다.
    expect(lines[0]).toBe("이미지 2장");
    expect(lines[1]).toContain("01.jpg");
  });

  it("PNG가 섞이면 게시하지 않고 JPG 내보내기를 안내한다", async () => {
    const { deps, lines } = cliDeps({ "01.png": PNG, "02.jpg": JPEG });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--publish", "--yes", "--no-brands"], deps)).toBe(1);
    expect(deps.upload).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("JPG로 내보내");
  });

  it("--publish는 확인을 받고, 거절하면 아무것도 올리지 않는다", async () => {
    const { deps } = cliDeps(two, { confirm: vi.fn(async () => false) });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--publish", "--no-brands", "--episode", EP], deps)).toBe(1);
    expect(deps.confirm).toHaveBeenCalledOnce();
    expect(deps.upload).not.toHaveBeenCalled();
  });

  it("--publish --yes는 순서대로 올리고 게시한다", async () => {
    const { deps } = cliDeps(two);
    expect(await runPublishCli(["--dir", "out/카드08", "--caption", "c", "--publish", "--yes", "--slug", "SDW 08", "--no-brands", "--episode", EP], deps)).toBe(0);
    expect(deps.confirm).not.toHaveBeenCalled();
    // --episode가 있으면 --slug 대신 편 폴더 아래에 올린다(게시 뒤 정리가 편을 알아보게).
    const keys = ["episode/newyear-store-2026-6/2026-10-14/01.jpg", "episode/newyear-store-2026-6/2026-10-14/02.jpg"];
    expect(vi.mocked(deps.upload).mock.calls.map((c) => c[0])).toEqual(keys);
    expect(deps.publish).toHaveBeenCalledWith({
      imageUrls: keys.map((k) => `https://cdn/${k}`),
      caption: "캡션 #DDP",
      locationId: undefined,
    });
  });

  it("--check는 확인 없이 올리고 준비까지만 한다 — 게시하지 않는다", async () => {
    const { deps, lines } = cliDeps(two);
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--check", "--no-brands"], deps)).toBe(0);
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.upload).toHaveBeenCalledTimes(2);
    expect(deps.prepare).toHaveBeenCalledOnce();
    expect(deps.publish).not.toHaveBeenCalled();
    expect(lines.at(-1)).toContain("게시하지 않았고");
  });

  it("--check와 --publish를 같이 주면 아무것도 하지 않는다", async () => {
    const { deps } = cliDeps(two);
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--check", "--publish", "--yes", "--no-brands"], deps)).toBe(1);
    expect(deps.upload).not.toHaveBeenCalled();
  });

  it("브랜드를 밝히지 않으면 드라이런도 멈춘다(--brands나 --no-brands 중 하나)", async () => {
    const { deps, lines } = cliDeps(two);
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--publish", "--yes"], deps)).toBe(1);
    expect(deps.upload).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("--no-brands를 붙여요");
    expect(deps.checkPermissions).not.toHaveBeenCalled();
  });

  it("허락 문이 이유를 돌려주면 올리지도 게시하지도 않고 이유를 보여 준다", async () => {
    const brands = JSON.stringify({ version: "publish-brands.v1", brands: [{ participantId: "pt1", uses: ["photo", "tag"] }, { participantId: "pt2" }] });
    const checkPermissions = vi.fn(async () => ["달빛: 허락 기록이 없어요. 허락을 받고 연락 보드에 남긴 뒤 게시해 주세요"]);
    const { deps, lines } = cliDeps(two, { checkPermissions }, { "b.json": brands });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--brands", "b.json", "--publish", "--yes"], deps)).toBe(1);
    expect(checkPermissions).toHaveBeenCalledWith([
      { participantId: "pt1", uses: ["photo", "tag"] },
      { participantId: "pt2", uses: ["photo"] }, // 안 적으면 사진
    ]);
    expect(deps.upload).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("허락 기록이 없어요");
  });

  it("허락 문을 넘으면 게시한다", async () => {
    const brands = JSON.stringify({ version: "publish-brands.v1", brands: [{ participantId: "pt1" }] });
    const { deps, lines } = cliDeps(two, {}, { "b.json": brands });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--brands", "b.json", "--publish", "--yes", "--episode", EP], deps)).toBe(0);
    expect(deps.publish).toHaveBeenCalledOnce();
    expect(lines.join("\n")).toContain("허락 문 통과");
  });

  it("브랜드 파일 형식이 틀리거나 빈 목록이면 멈춘다", async () => {
    const empty = JSON.stringify({ version: "publish-brands.v1", brands: [] });
    const { deps, lines } = cliDeps(two, {}, { "b.json": empty, "x.json": "{" });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--brands", "b.json"], deps)).toBe(1);
    expect(lines.join("\n")).toContain("--no-brands를 붙여요");
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--brands", "x.json"], deps)).toBe(1);
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--brands", "b.json", "--no-brands"], deps)).toBe(1);
    expect(deps.checkPermissions).not.toHaveBeenCalled();
  });

  it("슬러그는 영문·숫자만 남긴다", () => {
    expect(toSlug("카드08 SDW")).toBe("08-sdw");
    expect(toSlug("카드뉴스")).toBe("post");
  });
});

describe("runPublishCli --episode(카드뉴스 편, 0084)", () => {
  const two = { "01.jpg": JPEG, "02.jpg": JPEG };
  const episodeDeps = () => approvedEpisode(two);

  it("드라이런은 편을 읽기만 하고 올림으로 표시하지 않는다", async () => {
    const episode = episodeDeps();
    const { deps, lines } = cliDeps(two, { episode });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--episode", "newyear-store-2026:6"], deps)).toBe(0);
    expect(episode.check).toHaveBeenCalledOnce();
    expect(episode.markPosted).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("표시하지 않아요");
  });

  it("--check도 올림으로 표시하지 않는다", async () => {
    const episode = episodeDeps();
    const { deps } = cliDeps(two, { episode });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--check", "--episode", "newyear-store-2026:6"], deps)).toBe(0);
    expect(deps.prepare).toHaveBeenCalledOnce();
    expect(episode.markPosted).not.toHaveBeenCalled();
  });

  it("실제 게시가 끝나면 media id와 주소로 올림 표시한다", async () => {
    const episode = episodeDeps();
    const { deps, lines } = cliDeps(two, { episode });
    expect(
      await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", "newyear-store-2026:6"], deps),
    ).toBe(0);
    expect(episode.markPosted).toHaveBeenCalledWith("newyear-store-2026:6", { mediaId: "M", permalink: "https://www.instagram.com/p/x/" });
    expect(lines.at(-1)).toContain("올림으로 표시했어요");
    // 게시 뒤 정리가 어느 편 사진인지 알 수 있게 편 폴더 아래에 올린다(storage-cleanup).
    expect(vi.mocked(deps.upload).mock.calls.map((c) => c[0])).toEqual([
      "episode/newyear-store-2026-6/2026-10-14/01.jpg",
      "episode/newyear-store-2026-6/2026-10-14/02.jpg",
    ]);
  });

  it("없는 편이면 게시 전에 멈춘다", async () => {
    const episode = episodeDeps();
    const { deps } = cliDeps(two, { episode });
    expect(
      await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", "newyear-store-2026:99"], deps),
    ).toBe(1);
    expect(deps.upload).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
  });

  it("표시에 실패해도 게시는 성공으로 두고 어드민에서 누르라고 알린다", async () => {
    const episode = { ...episodeDeps(), markPosted: vi.fn(async () => ({ ok: false, reason: "DB 오류" }) as const) };
    const { deps, lines } = cliDeps(two, { episode });
    expect(
      await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", "newyear-store-2026:6"], deps),
    ).toBe(0);
    expect(lines.at(-1)).toContain("어드민");
  });
});

describe("runPublishCli 게시 방법과 폴더 장 기록(0110, 2026-12-22)", () => {
  const two = { "01.jpg": JPEG, "02.jpg": new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7]) };
  const viaEpisode = (publishVia: "web_schedule" | "ig_publish" | "app_manual" | null) => ({
    ...approvedEpisode(two),
    check: vi.fn(async () => ({ ok: true, label: "14편 웹 예약", publishVia }) as const),
    noteSlides: vi.fn(async () => ({ ok: true }) as const),
  });

  it("웹 예약 편은 --publish가 업로드 전에 멈춘다", async () => {
    const episode = viaEpisode("web_schedule");
    const { deps, lines } = cliDeps(two, { episode });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", EP], deps)).toBe(1);
    expect(deps.upload).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("게시 방법이 인스타 웹 예약이에요");
  });

  it("앱에서 직접 편도 --publish는 멈추고, --check와 드라이런은 이유를 보여 주고 계속한다", async () => {
    const pub = cliDeps(two, { episode: viaEpisode("app_manual") });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", EP], pub.deps)).toBe(1);
    const chk = cliDeps(two, { episode: viaEpisode("web_schedule") });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--check", "--episode", EP], chk.deps)).toBe(0);
    expect(chk.lines.join("\n")).toContain("--publish는 이 편에서 멈춰요");
    const dry = cliDeps(two, { episode: viaEpisode("web_schedule") });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--episode", EP], dry.deps)).toBe(0);
    expect(dry.lines.join("\n")).toContain("--publish는 이 편에서 멈춰요");
  });

  it("ig:publish 편과 안 정한 편은 예전처럼 올린다", async () => {
    for (const via of ["ig_publish", null] as const) {
      const { deps } = cliDeps(two, { episode: viaEpisode(via) });
      expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", EP], deps)).toBe(0);
      expect(deps.publish).toHaveBeenCalledOnce();
    }
  });

  it("--check, --preview, --publish는 읽은 폴더의 장 묶음 지문을 남기고, 드라이런은 남기지 않는다", async () => {
    const want = { sha256: slidesBundleSha256(["01.jpg", "02.jpg"].map((n) => sha256Hex(two[n as keyof typeof two]))), count: 2 };
    const check = viaEpisode("ig_publish");
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--check", "--episode", EP], cliDeps(two, { episode: check }).deps)).toBe(0);
    expect(check.noteSlides).toHaveBeenCalledWith(EP, want);
    const dry = viaEpisode("ig_publish");
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--episode", EP], cliDeps(two, { episode: dry }).deps)).toBe(0);
    expect(dry.noteSlides).not.toHaveBeenCalled();
    // 기록에 실패해도 흐름은 멈추지 않는다.
    const failing = { ...viaEpisode("ig_publish"), noteSlides: vi.fn(async () => ({ ok: false, reason: "0110 전" }) as const) };
    const r = cliDeps(two, { episode: failing });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--check", "--episode", EP], r.deps)).toBe(0);
    expect(r.lines.join("\n")).toContain("폴더 장 기록을 남기지 못했어요: 0110 전");
  });
});

describe("runPublishCli --publish 승인 대조(0090)", () => {
  const two = { "01.jpg": JPEG, "02.jpg": new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]) };
  const run = (deps: CliDeps, extra: string[] = ["--episode", EP]) =>
    runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", ...extra], deps);

  it("지금은 승인을 강제하지 않는다(REQUIRE_APPROVAL = false, 2026-12-08 헤더 결정)", () => {
    expect(REQUIRE_APPROVAL).toBe(false);
  });

  it("--episode 없이는 예전처럼 게시하고 경고와 approval: none을 남긴다", async () => {
    const { deps, lines } = cliDeps(two);
    expect(await run(deps, [])).toBe(0);
    expect(deps.publish).toHaveBeenCalledOnce();
    expect(lines).toContain(`! ${NO_APPROVAL_WARNING}`);
    expect(lines.find((l) => l.startsWith("게시 기록:"))).toContain('"approval":"none"');
  });

  it("그 편에 미리보기가 없으면 예전처럼 게시하고 경고와 approval: none을 남긴다", async () => {
    const episode = { ...approvedEpisode(two), approved: vi.fn(async () => ({ ok: "none" as const })) };
    const { deps, lines } = cliDeps(two, { episode });
    expect(await run(deps)).toBe(0);
    expect(deps.publish).toHaveBeenCalledOnce();
    expect(lines).toContain(`! ${NO_APPROVAL_WARNING}`);
    expect(lines.find((l) => l.startsWith("게시 기록:"))).toContain('"approval":"none"');
    expect(episode.markPosted).toHaveBeenCalledOnce();
  });

  it("미리보기가 있는데 승인 기록이 없으면 멈춘다", async () => {
    const episode = { ...approvedEpisode(two), approved: vi.fn(async () => ({ ok: false as const, reason: "관리자 승인 기록이 없어요" })) };
    const { deps, lines } = cliDeps(two, { episode });
    expect(await run(deps)).toBe(1);
    expect(deps.upload).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("승인 기록이 없어요");
  });

  it("승인 뒤 미리보기를 다시 만들었으면 멈춘다", async () => {
    const episode = { ...approvedEpisode(two), approved: vi.fn(async () => ({ ok: false as const, reason: "승인한 뒤 바뀐 게 있어요. 장이 바뀌어 다시 봐야 해요" })) };
    const { deps, lines } = cliDeps(two, { episode });
    expect(await run(deps)).toBe(1);
    expect(deps.publish).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("장이 바뀌어 다시 봐야 해요");
  });

  it("폴더의 장이 승인한 장과 다르면 멈추고 몇 장째인지 알려 준다", async () => {
    const episode = approvedEpisode(two, { slideSha256: [sha256Hex(JPEG), "0".repeat(64)] });
    const { deps, lines } = cliDeps(two, { episode });
    expect(await run(deps)).toBe(1);
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.upload).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("2장");
    expect(lines.join("\n")).toContain("--preview로 미리보기를 다시");
  });

  it("장 수나 캡션이 다르면 멈춘다", async () => {
    const more = approvedEpisode(two, { slideSha256: [sha256Hex(JPEG)] });
    const a = cliDeps(two, { episode: more });
    expect(await run(a.deps)).toBe(1);
    expect(a.lines.join("\n")).toContain("장 수가 달라요");
    const cap = approvedEpisode(two, { captionSha256: sha256Hex("다른 캡션") });
    const b = cliDeps(two, { episode: cap });
    expect(await run(b.deps)).toBe(1);
    expect(b.lines.join("\n")).toContain("캡션이 승인한 캡션과 달라요");
    expect(b.deps.publish).not.toHaveBeenCalled();
  });

  it("같으면 대조를 통과하고 게시한다", async () => {
    const { deps, lines } = cliDeps(two);
    expect(await run(deps)).toBe(0);
    expect(lines.join("\n")).toContain("승인 대조 통과");
    expect(lines.join("\n")).not.toContain(NO_APPROVAL_WARNING);
    expect(lines.find((l) => l.startsWith("게시 기록:"))).toContain('"approval":"matched"');
    expect(deps.publish).toHaveBeenCalledOnce();
  });
});

describe("runPublishCli --preview(관리자 승인 미리보기, 0090)", () => {
  const slides = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${String(i + 1).padStart(2, "0")}.jpg`, new Uint8Array([0xff, 0xd8, 0xff, i])]));
  function previewDeps() {
    return {
      now: () => "2026-12-08T05:02:03.456Z",
      upload: vi.fn(async (path: string) => path),
      save: vi.fn(async () => ({ ok: true as const, line: "6편 미리보기를 남겼어요" })),
    };
  }
  const run = (deps: CliDeps, extra: string[]) => runPublishCli(["--dir", "d", "--caption", "c", "--preview", ...extra], deps);

  it("썸네일을 만들 수 있으면 장마다 thumb/NN.jpg도 올린다(관리자 카드뉴스 뷰, egress 한도)", async () => {
    const preview = { ...previewDeps(), thumbnail: vi.fn(async () => new Uint8Array([1])) };
    const { deps } = cliDeps(slides(2), { preview });
    expect(await run(deps, ["--no-brands", "--episode", EP])).toBe(0);
    expect(preview.upload.mock.calls.map((c) => c[0])).toEqual([
      "newyear-store-2026-6/20261208T050203Z/01.jpg",
      "newyear-store-2026-6/20261208T050203Z/thumb/01.jpg",
      "newyear-store-2026-6/20261208T050203Z/02.jpg",
      "newyear-store-2026-6/20261208T050203Z/thumb/02.jpg",
      "newyear-store-2026-6/20261208T050203Z/caption.txt",
    ]);
    // 승인 대조에 쓰는 장 경로에는 썸네일이 들어가지 않는다.
    const row = (preview.save.mock.calls[0] as unknown as [string, { slidePaths: string[] }])[1];
    expect(row.slidePaths).toEqual(["newyear-store-2026-6/20261208T050203Z/01.jpg", "newyear-store-2026-6/20261208T050203Z/02.jpg"]);
  });

  it("인스타 API와 공개 버킷을 부르지 않고 20장까지 비공개로 올려 지문과 함께 남긴다", async () => {
    const files = slides(20);
    const preview = previewDeps();
    const { deps, lines } = cliDeps(files, { preview });
    expect(await run(deps, ["--no-brands", "--episode", EP])).toBe(0);
    expect(deps.prepare).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
    expect(deps.upload).not.toHaveBeenCalled();
    expect(deps.confirm).not.toHaveBeenCalled();
    const paths = preview.upload.mock.calls.map((c) => c[0]);
    expect(paths).toHaveLength(21);
    expect(paths[0]).toBe("newyear-store-2026-6/20261208T050203Z/01.jpg");
    expect(paths.at(-1)).toBe("newyear-store-2026-6/20261208T050203Z/caption.txt");
    const [ref, row] = preview.save.mock.calls[0] as unknown as [string, { slidePaths: string[]; slideSha256: string[]; caption: string; preparedAt: string; gateResult: unknown }];
    expect(ref).toBe(EP);
    expect(row.slidePaths).toHaveLength(20);
    expect(row.slideSha256).toEqual(Object.keys(files).sort().map((n) => sha256Hex(files[n])));
    expect(row.slideSha256[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(row.caption).toBe(CAPTION);
    expect(row.preparedAt).toBe("2026-12-08T05:02:03.456Z");
    expect(row.gateResult).toEqual({ checkedAt: "2026-12-08T05:02:03.456Z", noBrands: true, brands: [], problems: [] });
    expect(lines.join("\n")).toContain("인스타에는 아무것도 올리지 않았어요");
  });

  it("21장은 받지 않는다. 같은 20장도 --check와 --publish는 10장 한도 그대로다", async () => {
    const a = cliDeps(slides(21), { preview: previewDeps() });
    expect(await run(a.deps, ["--no-brands", "--episode", EP])).toBe(1);
    expect(a.deps.preview!.upload).not.toHaveBeenCalled();
    const b = cliDeps(slides(20));
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--check", "--no-brands"], b.deps)).toBe(1);
    expect(b.deps.upload).not.toHaveBeenCalled();
  });

  it("허락 문에 걸려도 미리보기는 만들고 걸린 곳을 기록한다(승인은 화면에서 막힘)", async () => {
    const brands = JSON.stringify({ version: "publish-brands.v1", brands: [{ participantId: "pt1", name: "달빛" }, { participantId: "pt2" }] });
    const checkPermissions = vi.fn(async () => ["달빛: 허락 기록이 없어요. 허락을 받고 연락 보드에 남긴 뒤 게시해 주세요"]);
    const preview = previewDeps();
    const { deps, lines } = cliDeps(slides(3), { checkPermissions, preview }, { "b.json": brands });
    expect(await run(deps, ["--brands", "b.json", "--episode", EP])).toBe(0);
    const row = (preview.save.mock.calls[0] as unknown as [string, { gateResult: { problems: string[]; brands: unknown[]; noBrands: boolean } }])[1];
    expect(row.gateResult.noBrands).toBe(false);
    expect(row.gateResult.brands).toEqual([{ participantId: "pt1", name: "달빛" }, { participantId: "pt2" }]);
    expect(row.gateResult.problems).toEqual(["달빛: 허락 기록이 없어요. 허락을 받고 연락 보드에 남긴 뒤 게시해 주세요"]);
    expect(lines.join("\n")).toContain("승인 버튼은 꺼져 있어요");
  });

  it("허락 문이 던지면 그 이유를 걸린 곳으로 기록한다", async () => {
    const brands = JSON.stringify({ version: "publish-brands.v1", brands: [{ participantId: "pt1" }] });
    const preview = previewDeps();
    const { deps } = cliDeps(slides(2), { checkPermissions: vi.fn(async () => Promise.reject(new Error("DB 끊김"))), preview }, { "b.json": brands });
    expect(await run(deps, ["--brands", "b.json", "--episode", EP])).toBe(0);
    const row = (preview.save.mock.calls[0] as unknown as [string, { gateResult: { problems: string[] } }])[1];
    expect(row.gateResult.problems[0]).toContain("DB 끊김");
  });

  it("브랜드를 밝히지 않았거나 --episode가 없으면 올리기 전에 멈춘다", async () => {
    const a = cliDeps(slides(2), { preview: previewDeps() });
    expect(await run(a.deps, ["--episode", EP])).toBe(1);
    expect(a.deps.preview!.upload).not.toHaveBeenCalled();
    const b = cliDeps(slides(2), { preview: previewDeps() });
    expect(await run(b.deps, ["--no-brands"])).toBe(1);
    expect(b.deps.preview!.upload).not.toHaveBeenCalled();
    expect(b.lines.join("\n")).toContain("--episode");
  });

  it("--preview는 --check나 --publish와 같이 쓰지 않는다", async () => {
    const { deps } = cliDeps(slides(2), { preview: previewDeps() });
    expect(await run(deps, ["--no-brands", "--episode", EP, "--publish", "--yes"])).toBe(1);
    expect(deps.preview!.upload).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
  });

  it("저장에 실패하면(0090 적용 전 등) 1로 끝내고 이유를 보여 준다", async () => {
    const preview = { ...previewDeps(), save: vi.fn(async () => ({ ok: false as const, reason: "장 지문 칸이 없어요. 마이그레이션 0090을 먼저 적용해 주세요" })) };
    const { deps, lines } = cliDeps(slides(2), { preview });
    expect(await run(deps, ["--no-brands", "--episode", EP])).toBe(1);
    expect(lines.join("\n")).toContain("0090");
  });
});

describe("runPublishCli 검사 기록(0092, PRD 인터뷰 10)", () => {
  const files = { "01.jpg": JPEG, "02.jpg": JPEG };
  const checkLog = () => ({ record: vi.fn(async () => ({ ok: true }) as const) });
  const steps = (log: ReturnType<typeof checkLog>) =>
    (log.record.mock.calls as unknown as [string, { step: string; result: string; summary: string | null }][]).map(([ref, e]) => `${ref} ${e.step} ${e.result}`);

  it("기본 드라이런은 --episode가 있어도 아무것도 남기지 않는다", async () => {
    const log = checkLog();
    const { deps, lines } = cliDeps(files, { checkLog: log });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--episode", EP], deps)).toBe(0);
    expect(log.record).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("회차 검사 기록은 --check, --preview, --publish부터 남아요");
  });

  it("--check는 허락 문과 드라이런 통과를 남긴다. --episode가 없으면 남기지 않는다", async () => {
    const log = checkLog();
    const { deps } = cliDeps(files, { checkLog: log });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--check", "--episode", EP], deps)).toBe(0);
    expect(steps(log)).toEqual([`${EP} permission_gate pass`, `${EP} dry_run pass`]);
    const log2 = checkLog();
    const b = cliDeps(files, { checkLog: log2 });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--check"], b.deps)).toBe(0);
    expect(log2.record).not.toHaveBeenCalled();
  });

  it("--check가 허락 문에 걸리면 허락 문과 드라이런 둘 다 걸림, 이유가 요약에 들어간다", async () => {
    const log = checkLog();
    const brands = JSON.stringify({ version: "publish-brands.v1", brands: [{ participantId: "pt1", name: "달빛" }] });
    const checkPermissions = vi.fn(async () => ["달빛: 허락 기록이 없어요"]);
    const { deps } = cliDeps(files, { checkLog: log, checkPermissions }, { "b.json": brands });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--brands", "b.json", "--check", "--episode", EP], deps)).toBe(1);
    expect(steps(log)).toEqual([`${EP} permission_gate fail`, `${EP} dry_run fail`]);
    expect((log.record.mock.calls[0] as unknown as [string, { summary: string }])[1].summary).toBe("달빛: 허락 기록이 없어요");
    expect(deps.upload).not.toHaveBeenCalled();
  });

  it("--check가 캐러셀 준비에서 멈추면 걸림을 남기고 예외는 그대로 던진다", async () => {
    const log = checkLog();
    const { deps } = cliDeps(files, { checkLog: log, prepare: vi.fn(async () => { throw new Error("컨테이너 ERROR"); }) });
    await expect(runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--check", "--episode", EP], deps)).rejects.toThrow("컨테이너 ERROR");
    expect(steps(log)).toEqual([`${EP} permission_gate pass`, `${EP} dry_run fail`]);
  });

  it("장 검사에 걸린 --check도 걸림으로 남긴다", async () => {
    const log = checkLog();
    const { deps } = cliDeps({ "01.png": PNG, "02.jpg": JPEG }, { checkLog: log });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--check", "--episode", EP], deps)).toBe(1);
    expect(steps(log)).toEqual([`${EP} dry_run fail`]);
  });

  it("--preview는 허락 문에 걸려도 미리보기를 만들고 허락 문 걸림, 미리보기 통과를 남긴다", async () => {
    const log = checkLog();
    const brands = JSON.stringify({ version: "publish-brands.v1", brands: [{ participantId: "pt1", name: "달빛" }] });
    const preview = { now: () => "2026-12-08T05:02:03.456Z", upload: vi.fn(async (p: string) => p), save: vi.fn(async () => ({ ok: true as const, line: "ok" })) };
    const { deps } = cliDeps(files, { checkLog: log, preview, checkPermissions: vi.fn(async () => ["달빛: 허락 기록이 없어요"]) }, { "b.json": brands });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--brands", "b.json", "--preview", "--episode", EP], deps)).toBe(0);
    expect(steps(log)).toEqual([`${EP} permission_gate fail`, `${EP} preview pass`]);
  });

  it("--publish의 장 검사 걸림은 드라이런이 아니라 게시 단계로 남고, 게시가 끝나면 게시 통과를 남긴다", async () => {
    const log = checkLog();
    const bad = cliDeps({ "01.png": PNG, "02.jpg": JPEG }, { checkLog: log });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", EP], bad.deps)).toBe(1);
    expect(steps(log)).toEqual([`${EP} publish fail`]);
    const log2 = checkLog();
    const ok = cliDeps(files, { checkLog: log2 });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", EP], ok.deps)).toBe(0);
    expect(steps(log2)).toEqual([`${EP} permission_gate pass`, `${EP} publish pass`]);
  });

  it("--publish가 승인과 달라 멈추면 게시 걸림", async () => {
    const log = checkLog();
    const ep = approvedEpisode(files, { captionSha256: "0".repeat(64) });
    const { deps } = cliDeps(files, { checkLog: log, episode: ep });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", EP], deps)).toBe(1);
    expect(steps(log)).toEqual([`${EP} permission_gate pass`, `${EP} publish fail`]);
  });

  it("기록에 실패해도 게시 흐름은 멈추지 않고 경고만 찍는다", async () => {
    const log = { record: vi.fn(async () => ({ ok: false, reason: "card_news_check 표가 없어요" }) as const) };
    const { deps, lines } = cliDeps(files, { checkLog: log });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands", "--publish", "--yes", "--episode", EP], deps)).toBe(0);
    expect(deps.publish).toHaveBeenCalled();
    expect(lines.join("\n")).toContain("! 검사 기록을 남기지 못했어요(permission_gate): card_news_check 표가 없어요");
  });
});

describe("runPublishCli 게시 직후 수집 표 기본 줄(2026-12-14)", () => {
  const two = { "01.jpg": JPEG, "02.jpg": JPEG };

  it("--episode 없이 올려도 기본 줄을 남기고, 잇기 목록에 바로 보인다고 알린다", async () => {
    const recordPost = vi.fn(async () => ({ ok: true }) as const);
    const { deps, lines } = cliDeps(two, { recordPost });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--publish", "--yes", "--no-brands"], deps)).toBe(0);
    expect(recordPost).toHaveBeenCalledWith({ mediaId: "M", permalink: "https://www.instagram.com/p/x/", timestamp: undefined, caption: "캡션 #DDP" });
    expect(lines.join("\n")).toContain("잇기 목록에 바로 보여요");
  });

  it("기본 줄 쓰기가 실패해도 게시는 성공이고, 주소로 잇는 길을 알린다", async () => {
    const recordPost = vi.fn(async () => {
      throw new Error("relation ig_media_snapshot does not exist");
    });
    const { deps, lines } = cliDeps(two, { recordPost });
    expect(await runPublishCli(["--dir", "d", "--caption", "c", "--publish", "--yes", "--no-brands"], deps)).toBe(0);
    const out = lines.join("\n");
    expect(out).toContain("수집 표에 게시물 줄을 남기지 못했어요");
    expect(out).toContain("https://www.instagram.com/p/x/를 넣어 이어 주세요");
  });

  it("드라이런과 --check는 기본 줄을 남기지 않는다", async () => {
    const recordPost = vi.fn(async () => ({ ok: true }) as const);
    const { deps } = cliDeps(two, { recordPost });
    await runPublishCli(["--dir", "d", "--caption", "c", "--no-brands"], deps);
    await runPublishCli(["--dir", "d", "--caption", "c", "--check", "--no-brands"], deps);
    expect(recordPost).not.toHaveBeenCalled();
  });
});
