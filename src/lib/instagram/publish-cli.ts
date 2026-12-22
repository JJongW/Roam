import { createHash } from "node:crypto";
import { countHashtags, isJpeg, validateCarousel, IG_LIMITS } from "./publish";
import { featuredBrandsSchema, type FeaturedBrand } from "./permission-gate";
import { compareWithApproved, PREVIEW_MAX_SLIDES, publishViaBlock, type PreviewGateResult } from "@/lib/card-news/approval";
import { slidesBundleSha256 } from "@/lib/card-news/bundle";
import type { CardNewsPublishVia } from "@/lib/types";
import { clipSummary, problemsSummary, type CheckEntry } from "@/lib/card-news/check-log";

/**
 * `npm run ig:publish`의 본체. 파일·네트워크·입력은 전부 deps로 받는다 — 기본이
 * **드라이런**이라 "드라이런은 아무 데도 안 올린다"를 테스트로 지키기 위해서다.
 * 실제 연결(Supabase Storage·Graph API·stdin)은 scripts/ig-publish.ts가 넣는다.
 */

export interface CliArgs {
  dir?: string;
  caption?: string;
  locationId?: string;
  slug?: string;
  /** 게시물에 나온 브랜드 목록 파일(publish-brands.v1). */
  brands?: string;
  /** 브랜드가 하나도 안 나오는 게시물이라고 밝힌다. */
  noBrands: boolean;
  publish: boolean;
  /** 게시 직전(캐러셀 FINISHED)까지만 실제로 해 본다. 공개되지 않는다. */
  check: boolean;
  /**
   * 관리자 승인용 미리보기만 만든다(2026-12-08 PRD 인터뷰 13, 시안 A). 인스타 API를 부르지 않고, 20장까지 받고,
   * 장과 캡션을 비공개 버킷에 올려 card_news_preview에 남긴다. --episode가 있어야 한다.
   */
  preview: boolean;
  yes: boolean;
  /** 카드뉴스 편(0084) `<박람회 slug>:<번호>`. 실제 게시가 끝나면 그 편을 올림으로 표시한다. */
  episode?: string;
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { publish: false, check: false, preview: false, yes: false, noBrands: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--dir") args.dir = next();
    else if (a === "--caption") args.caption = next();
    else if (a === "--location-id") args.locationId = next();
    else if (a === "--slug") args.slug = next();
    else if (a === "--brands") args.brands = next();
    else if (a === "--no-brands") args.noBrands = true;
    else if (a === "--publish") args.publish = true;
    else if (a === "--check") args.check = true;
    else if (a === "--preview") args.preview = true;
    else if (a === "--yes" || a === "-y") args.yes = true;
    else if (a === "--episode") args.episode = next();
  }
  return args;
}

export interface CliDeps {
  /** 폴더 안 파일 이름들. */
  listDir(dir: string): Promise<string[]>;
  readFile(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string>;
  /** 공개 URL로 올리고 URL을 돌려준다. 드라이런에선 부르지 않는다. */
  upload(key: string, bytes: Uint8Array): Promise<string>;
  publish(input: { imageUrls: string[]; caption: string; locationId?: string }): Promise<{ mediaId: string; permalink?: string; timestamp?: string }>;
  /** 게시 직전까지만(--check). 캐러셀 컨테이너가 FINISHED면 돌아온다. */
  prepare(input: { imageUrls: string[]; caption: string; locationId?: string }): Promise<{ creationId: string; itemCount: number }>;
  /** y/n 확인. --yes면 부르지 않는다. */
  confirm(question: string): Promise<boolean>;
  out(line: string): void;
  today(): string;
  /** 허락 문. 게시물에 나온 브랜드의 막는 이유 목록(없으면 빈 배열). 읽기만 한다. */
  checkPermissions(featured: FeaturedBrand[]): Promise<string[]>;
  /**
   * 카드뉴스 편(--episode). check는 읽기만(편이 있나, 없으면 이유), markPosted는 실제 게시가 끝난 뒤에만 부른다.
   * 없으면 --episode를 받지 않는다.
   */
  episode?: {
    /** publishVia(0110)가 웹 예약이나 앱에서 직접이면 --publish는 멈추고, 다른 모드는 이유를 보여 준다. */
    check(ref: string): Promise<{ ok: true; label: string; publishVia?: CardNewsPublishVia | null } | { ok: false; reason: string }>;
    /**
     * 이번에 읽은 폴더의 장 묶음 지문과 장 수를 편에 남긴다(0110 slides_seen). --check, --preview, --publish에서만 부른다.
     * 관리자는 미리보기 뒤에 본 폴더가 미리보기와 다르면 "미리보기가 옛 판이에요"를 띄우고 승인을 푼다. 실패해도 흐름은 멈추지 않는다.
     */
    noteSlides?(ref: string, seen: { sha256: string; count: number }): Promise<{ ok: true } | { ok: false; reason: string }>;
    markPosted(ref: string, res: { mediaId: string; permalink?: string }): Promise<{ ok: true; line: string } | { ok: false; reason: string }>;
    /**
     * 실제 게시 전에 그 편의 지금 승인을 읽는다(읽기만). 승인한 미리보기의 장 지문과 승인한 캡션 지문, 멈출 이유,
     * 또는 그 편에 미리보기가 아예 없음(none: 0086, 0090, 버킷이 없어 만들 수 없었던 경우 포함).
     */
    approved?(
      ref: string,
    ): Promise<{ ok: true; slideSha256: string[]; captionSha256: string } | { ok: false; reason: string } | { ok: "none" }>;
  };
  /**
   * --preview. 인스타 API는 부르지 않는다. upload는 비공개 버킷(card-preview)에 올리고 버킷 안 경로를 돌려준다
   * (버킷이 없거나 공개면 던진다). save는 card_news_preview 한 줄을 덮어쓴다. now는 만든 시각.
   */
  preview?: {
    now(): string;
    upload(path: string, bytes: Uint8Array, contentType: string): Promise<string>;
    /**
     * 관리자 썸네일(가로 THUMB_WIDTH px, lib/card-news/approval.ts)을 만든다. 있으면 장마다 `<폴더>/thumb/NN.jpg`로 같이 올린다(2026-12-13, Supabase egress 한도).
     * 관리자 화면은 썸네일만 받고 원본은 크게 볼 때만 받는다. 없으면 썸네일 없이 올리고 화면은 원본을 쓴다.
     */
    thumbnail?(bytes: Uint8Array): Promise<Uint8Array>;
    save(
      ref: string,
      row: { slidePaths: string[]; caption: string; preparedAt: string; slideSha256: string[]; gateResult: PreviewGateResult },
    ): Promise<{ ok: true; line: string } | { ok: false; reason: string }>;
  };
  /**
   * 검사 기록(0092, PRD 인터뷰 10). --episode가 있고 --check, --preview, --publish일 때만 부른다. 기본 드라이런은 아무 데도
   * 쓰지 않는다. 기록에 실패해도(0092 적용 전 등) 게시 흐름은 멈추지 않고 경고만 찍는다.
   */
  checkLog?: {
    record(ref: string, entry: Omit<CheckEntry, "source">): Promise<{ ok: true } | { ok: false; reason: string }>;
  };
  /**
   * 게시 직후 수집 표(ig_media_snapshot, 0088)에 숫자 없는 기본 줄을 남긴다. --episode가 없어도 부른다 — 관리자 > 콘텐츠의
   * 인스타 게시물 잇기 목록에 다음 날 수집을 기다리지 않고 바로 뜨게 하려는 것. 실패해도 게시는 끝났으니 경고만 찍는다.
   */
  recordPost?(post: { mediaId: string; permalink?: string; timestamp?: string; caption: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
}

/**
 * 승인 없이 게시하는 길을 막을지. 지금은 false다(2026-12-08 헤더 결정): 운영에 0090, 버킷 card-preview, ADMIN_SLACK_USER_IDS가
 * 아직 없어 승인을 할 수 없는데 12-10부터 카드뉴스가 올라간다. 미리보기가 있는 편은 지금도 승인과 지문이 맞아야 게시한다.
 * 운영 준비가 끝나면 Ted 결정으로 true로 바꾼다(env가 아니라 이 상수 하나). 결정 기록: docs/decisions/2026-12-08_관리자-개편-게시-미리보기.md
 */
export const REQUIRE_APPROVAL = false;

/** 미리보기도 승인도 없이 게시할 때 남기는 경고. */
export const NO_APPROVAL_WARNING = "이 편은 미리보기와 승인 없이 올라가요. 관리자 승인을 쓰려면 먼저 --preview를 돌려 주세요.";

/** 장과 캡션 지문(sha256, 16진수). 미리보기와 게시 직전 대조가 같은 함수를 쓴다. 캡션은 승인 API처럼 문자열 그대로 잰다. */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;

/** 저장 경로용 슬러그 — 영문·숫자·하이픈만. 한글 폴더명이면 post로. */
export function toSlug(s: string): string {
  const slug = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "post";
}

/** 공개 버킷 ig-publish에서 편과 이어진 사진의 맨 앞 폴더(`episode/<slug>-<번호>/<날짜>/NN.jpg`). */
export const PUBLISH_EPISODE_ROOT = "episode";

/**
 * 공개 버킷 ig-publish에 올릴 폴더. --episode가 있으면 편 폴더 아래에 둬서, 게시 뒤 정리(lib/card-news/storage-cleanup.ts)가
 * 어느 편 사진인지 알 수 있게 한다(2026-12-08). 없으면 예전처럼 `<날짜>-<폴더 이름>`이다(어느 편 것인지 모른다).
 */
export function publishPrefix(opts: { today: string; episode?: string; fallbackName: string }): string {
  if (opts.episode !== undefined) return `${PUBLISH_EPISODE_ROOT}/${toSlug(opts.episode.replace(":", "-"))}/${opts.today}`;
  return `${opts.today}-${toSlug(opts.fallbackName)}`;
}

/** 성공하면 0, 멈추면 1(검사 실패·취소). 예외는 호출자가 받는다. */
export async function runPublishCli(argv: string[], deps: CliDeps): Promise<number> {
  const args = parseArgs(argv);
  const { out } = deps;
  const record = recorder(args, deps);
  if (!args.dir || !args.caption) {
    out("사용법: npm run ig:publish -- --dir <이미지 폴더> --caption <캡션.txt> (--brands <브랜드.json> | --no-brands) [--location-id <id>] [--slug <이름>] [--episode <박람회 slug>:<번호>] [--preview | --check | --publish] [--yes]");
    return 1;
  }
  if ([args.check, args.publish, args.preview].filter(Boolean).length > 1) {
    out("--preview, --check, --publish는 하나만 붙여요. 승인용 미리보기는 --preview, 확인만 하려면 --check, 게시하려면 --publish예요");
    return 1;
  }

  // 파일 이름 순서가 곧 장 순서다(01.jpg, 02.jpg …).
  const names = (await deps.listDir(args.dir)).filter((n) => IMAGE_EXT.test(n)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const caption = (await deps.readText(args.caption)).replace(/\s+$/, "");
  const files = await Promise.all(names.map(async (n) => ({ name: n, bytes: await deps.readFile(`${args.dir}/${n}`) })));

  out(`이미지 ${files.length}장`);
  for (const [i, f] of files.entries()) out(`  ${String(i + 1).padStart(2, "0")}  ${f.name}  ${(f.bytes.length / 1024).toFixed(0)}KB${isJpeg(f.bytes) ? "" : "  ← JPEG 아님"}`);
  out(`캡션 ${[...caption].length}/${IG_LIMITS.captionChars}자, 해시태그 ${countHashtags(caption)}/${IG_LIMITS.hashtags}개`);
  out("---");
  out(caption);
  out("---");

  // 미리보기는 인스타 API를 부르지 않으니 20장까지 받는다. 실제 게시와 --check는 그대로 10장까지다.
  const errors = validateCarousel({ imageCount: files.length, caption, maxImages: args.preview ? PREVIEW_MAX_SLIDES : undefined });
  const notJpeg = files.filter((f) => !isJpeg(f.bytes)).map((f) => f.name);
  if (notJpeg.length) {
    // sharp가 의존성에 없어 변환하지 않는다. Figma 내보내기에서 JPG를 고르면 된다.
    errors.push(`JPEG가 아닌 파일: ${notJpeg.join(", ")} — Figma에서 JPG로 내보내 주세요 (Instagram API는 JPEG만 받아요)`);
  }
  if (errors.length) {
    for (const e of errors) out(`✗ ${e}`);
    // 단계는 돌린 모드대로: --preview는 미리보기, --publish는 게시, --check는 드라이런(게시 걸림이 드라이런 칸을 덮지 않게).
    await record(args.preview ? "preview" : args.publish ? "publish" : "dry_run", "fail", problemsSummary(errors), { problems: errors });
    return 1;
  }

  // 허락 문 — 드라이런에서도 본다(드라이런이 통과했는데 게시에서 막히면 헷갈린다).
  // 브랜드를 밝히는 방법이 틀리면(둘 다 없음, 파일 오류) 늘 멈춘다. 허락 기록에 걸린 곳은 --preview만 멈추지 않고 기록해
  // 관리자 승인 버튼을 막는다(인터뷰 13: 고칠 곳을 화면에서 보게).
  const gate = await permissionGate(args, deps);
  const gateProblems = [...gate.usage, ...gate.problems];
  await record(
    "permission_gate",
    gateProblems.length ? "fail" : "pass",
    gateProblems.length ? problemsSummary(gateProblems) : gate.noBrands ? "브랜드 없음(--no-brands)" : `브랜드 ${gate.brands.length}곳 모두 허락 기록이 있어요`,
    { problems: gateProblems, noBrands: gate.noBrands, brands: gate.brands.map((b) => b.participantId) },
  );
  if (gate.usage.length || (gate.problems.length && !args.preview)) {
    out("✗ 허락 문에서 멈췄어요");
    for (const e of gateProblems) out(`  ✗ ${e}`);
    if (args.check) await record("dry_run", "fail", "허락 문에서 멈췄어요", { problems: gateProblems });
    if (args.preview) await record("preview", "fail", "허락 문에서 멈췄어요", { problems: gateProblems });
    if (args.publish) await record("publish", "fail", "허락 문에서 멈췄어요", { problems: gateProblems });
    return 1;
  }
  // 카드뉴스 편 — 게시 전에 편이 있는지 본다(읽기만). 게시한 뒤에 못 찾으면 늦다.
  if (args.episode !== undefined) {
    if (!deps.episode) {
      out("✗ --episode를 쓸 수 없는 실행이에요");
      return 1;
    }
    const found = await deps.episode.check(args.episode);
    if (!found.ok) {
      out(`✗ ${found.reason}`);
      return 1;
    }
    out(`카드뉴스 편: ${found.label}${args.publish ? " — 게시하면 올림으로 표시해요" : " — 드라이런과 --check에선 표시하지 않아요"}`);
    // 게시 방법(0110). 웹 예약이나 앱으로 올리는 편을 여기서 또 올리면 같은 게시물이 두 번 올라간다.
    const viaBlock = publishViaBlock(found.publishVia);
    if (viaBlock) {
      if (args.publish) {
        out(`✗ ${viaBlock}`);
        await record("publish", "fail", viaBlock, null);
        return 1;
      }
      out(`! ${viaBlock}. --publish는 이 편에서 멈춰요`);
    }
    // 이번에 읽은 폴더의 장을 편에 남긴다. 미리보기와 다르면 관리자에 옛 판 경고가 뜨고 승인이 풀린다(2026-12-22).
    if ((args.check || args.preview || args.publish) && deps.episode.noteSlides) {
      const noted = await deps.episode
        .noteSlides(args.episode, { sha256: slidesBundleSha256(files.map((f) => sha256Hex(f.bytes))), count: files.length })
        .catch((e: unknown) => ({ ok: false as const, reason: e instanceof Error ? e.message : String(e) }));
      if (!noted.ok) out(`! 폴더 장 기록을 남기지 못했어요: ${noted.reason}`);
    }
  }

  if (args.preview) {
    try {
      const code = await makePreview(args, deps, files, caption, gate);
      await record(
        "preview",
        code === 0 ? "pass" : "fail",
        code === 0 ? `${files.length}장과 캡션을 비공개 저장소에 올렸어요` : "미리보기를 남기지 못했어요",
        { slideCount: files.length },
      );
      return code;
    } catch (e) {
      await record("preview", "fail", e instanceof Error ? e.message : String(e), { slideCount: files.length });
      throw e;
    }
  }

  // 실제 게시. 그 편에 미리보기가 있으면 승인과 지문이 맞아야 한다(바뀐 장, 다시 만든 미리보기, 승인 없음은 멈춤).
  // 미리보기가 없거나 --episode가 없으면 REQUIRE_APPROVAL이 false인 동안 예전처럼 게시하고 경고와 approval: "none"을 남긴다.
  let approval: "matched" | "none" = "none";
  if (args.publish) {
    let found: Awaited<ReturnType<NonNullable<NonNullable<CliDeps["episode"]>["approved"]>>> | null = null;
    if (args.episode !== undefined) {
      if (!deps.episode?.approved) {
        out("✗ 이 실행에선 승인 기록을 읽을 수 없어 게시하지 않아요");
        return 1;
      }
      found = await deps.episode.approved(args.episode);
    }
    if (found === null || found.ok === "none") {
      if (REQUIRE_APPROVAL) {
        out(
          args.episode === undefined
            ? "✗ 게시는 관리자에서 승인한 편만 해요. --episode <박람회 slug>:<번호>를 붙여 주세요"
            : "✗ 이 편은 미리보기와 승인이 없어요. --preview로 만들고 관리자에서 승인해 주세요",
        );
        await record("publish", "fail", "미리보기와 승인이 없어요", null);
        return 1;
      }
      out(`! ${NO_APPROVAL_WARNING}`);
    } else if (!found.ok) {
      out(`✗ ${found.reason}`);
      await record("publish", "fail", found.reason, null);
      return 1;
    } else {
      const diff = compareWithApproved({ slideSha256: files.map((f) => sha256Hex(f.bytes)), captionSha256: sha256Hex(caption) }, found);
      if (diff.length) {
        out("✗ 승인한 장과 캡션이 지금 폴더와 달라 게시하지 않았어요");
        for (const d of diff) out(`  ✗ ${d}`);
        out("  고친 게 맞으면 --preview로 미리보기를 다시 만들고 관리자에서 다시 승인해 주세요");
        await record("publish", "fail", `승인한 것과 달라요: ${problemsSummary(diff)}`, { problems: diff });
        return 1;
      }
      approval = "matched";
      out(`승인 대조 통과 — ${files.length}장과 캡션이 관리자에서 승인한 것과 같아요`);
    }
  }

  if (!args.publish && !args.check) {
    out("드라이런이라 아무것도 올리지 않았어요. 실제 API로 확인하려면 --check, 게시하려면 --publish를 붙여 주세요.");
    if (args.episode !== undefined) out("회차 검사 기록은 --check, --preview, --publish부터 남아요.");
    return 0;
  }
  // --check는 공개되지 않으니 확인을 묻지 않는다(이미지는 Storage 공개 버킷에는 올라간다).
  if (args.publish && !args.yes && !(await deps.confirm("이대로 인스타에 게시할까요? 게시하면 바로 공개돼요 (y/N) "))) {
    out("취소했어요.");
    return 1;
  }

  const prefix = publishPrefix({ today: deps.today(), episode: args.episode, fallbackName: args.slug ?? args.dir.split("/").filter(Boolean).pop() ?? "" });
  const imageUrls: string[] = [];
  try {
    for (const [i, f] of files.entries()) {
      imageUrls.push(await deps.upload(`${prefix}/${String(i + 1).padStart(2, "0")}.jpg`, f.bytes));
    }
    out(`이미지 업로드 ${imageUrls.length}장 (${prefix}/)`);

    if (args.check) {
      const prep = await deps.prepare({ imageUrls, caption, locationId: args.locationId });
      out(`확인 끝. ${prep.itemCount}장 캐러셀을 게시할 수 있어요(컨테이너 ${prep.creationId}). 게시하지 않았고, 컨테이너는 24시간 뒤 사라져요.`);
      await record("dry_run", "pass", `${prep.itemCount}장 캐러셀 준비 끝, 게시하지 않았어요`, { mode: "check", slideCount: prep.itemCount });
      return 0;
    }
  } catch (e) {
    // 업로드나 캐러셀 준비에서 멈춘 것도 걸림으로 남긴다(--check는 드라이런, --publish는 게시). 예외는 그대로 호출자에게.
    await record(args.check ? "dry_run" : "publish", "fail", e instanceof Error ? e.message : String(e), args.check ? { mode: "check" } : null);
    throw e;
  }

  let res: Awaited<ReturnType<CliDeps["publish"]>>;
  try {
    res = await deps.publish({ imageUrls, caption, locationId: args.locationId });
  } catch (e) {
    await record("publish", "fail", e instanceof Error ? e.message : String(e), null);
    throw e;
  }
  await record("publish", "pass", `게시했어요(${files.length}장)`, { mediaId: res.mediaId, approval });
  out(`게시했어요: ${res.permalink ?? `media ${res.mediaId}`}`);
  // 게시 결과 기록(한 줄 JSON). 승인 없이 올렸는지 나중에 찾을 수 있게 남긴다.
  out(`게시 기록: ${JSON.stringify({ mediaId: res.mediaId, episode: args.episode ?? null, approval })}`);
  let listed = false;
  if (deps.recordPost) {
    const r = await deps.recordPost({ mediaId: res.mediaId, permalink: res.permalink, timestamp: res.timestamp, caption }).catch((e: unknown) => ({
      ok: false as const,
      reason: e instanceof Error ? e.message : String(e),
    }));
    listed = r.ok;
    if (!r.ok) out(`! 수집 표에 게시물 줄을 남기지 못했어요: ${r.reason}. 관리자 잇기 칸에 media ${res.mediaId}나 게시물 주소를 넣어 이을 수 있어요`);
  }
  if (args.episode !== undefined && deps.episode) {
    // 게시는 이미 됐다. 표시에 실패해도 게시를 실패로 돌리지 않고 어드민에서 누르라고 알린다.
    const marked = await deps.episode.markPosted(args.episode, res);
    out(marked.ok ? marked.line : `! 편을 올림으로 표시하지 못했어요: ${marked.reason}. 어드민 할 일 > 카드뉴스에서 눌러 주세요`);
  } else {
    // 편 없이 올린 게시물은 성과가 행사에 붙지 않는다. 기본 줄을 남겼으면 바로, 아니면 주소나 media id로 어드민에서 잇는다.
    out(
      listed
        ? "--episode 없이 올려서 카드뉴스 편과 잇지 않았어요. 관리자 > 콘텐츠에서 편의 인스타 게시물 잇기 목록에 바로 보여요"
        : `--episode 없이 올려서 카드뉴스 편과 잇지 않았어요. 관리자 > 콘텐츠의 인스타 게시물 잇기에 ${res.permalink ?? `media ${res.mediaId}`}를 넣어 이어 주세요`,
    );
  }
  return 0;
}

/**
 * 검사 기록을 남기는 함수. --episode가 있고 --check, --preview, --publish일 때만 남긴다(기본 드라이런은 쓰지 않는다).
 * 기록 실패는 경고 한 줄로 끝낸다. 게시 흐름이 기록 표(0092) 때문에 멈추면 안 된다.
 */
function recorder(args: CliArgs, deps: CliDeps) {
  const on = args.episode !== undefined && (args.check || args.preview || args.publish) && !!deps.checkLog;
  return async (step: CheckEntry["step"], result: CheckEntry["result"], summary: string | null, detail: Record<string, unknown> | null) => {
    if (!on) return;
    let r: { ok: true } | { ok: false; reason: string };
    try {
      r = await deps.checkLog!.record(args.episode!, { step, result, summary: clipSummary(summary), detail });
    } catch (e) {
      r = { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
    if (!r.ok) deps.out(`! 검사 기록을 남기지 못했어요(${step}): ${r.reason}`);
  };
}

interface GateOutcome {
  /** 브랜드를 밝히는 방법이 틀림(플래그, 파일). 늘 멈춘다. */
  usage: string[];
  /** 허락 기록에 걸린 이유(해요체, 브랜드 이름이 앞에 붙음). */
  problems: string[];
  noBrands: boolean;
  brands: FeaturedBrand[];
}

/** 게시물의 브랜드를 읽어 허락 문을 돌린다. */
async function permissionGate(args: CliArgs, deps: CliDeps): Promise<GateOutcome> {
  const usage = (m: string[]): GateOutcome => ({ usage: m, problems: [], noBrands: false, brands: [] });
  if (args.brands && args.noBrands) return usage(["--brands와 --no-brands는 같이 쓸 수 없어요"]);
  if (args.noBrands) {
    deps.out("브랜드 없음(--no-brands) — 허락 문을 건너뛰어요");
    return { usage: [], problems: [], noBrands: true, brands: [] };
  }
  if (!args.brands)
    return usage(["게시물에 나온 브랜드를 --brands <파일>로 알려 주세요. 브랜드가 하나도 안 나오면 --no-brands를 붙여요"]);
  let raw: unknown;
  try {
    raw = JSON.parse(await deps.readText(args.brands));
  } catch {
    return usage([`브랜드 파일을 읽지 못했어요: ${args.brands}`]);
  }
  const parsed = featuredBrandsSchema.safeParse(raw);
  if (!parsed.success) return usage(parsed.error.issues.map((i) => `브랜드 파일 형식이 맞지 않아요: ${i.path.join(".") || "파일"} ${i.message}`));
  let problems: string[];
  try {
    problems = await deps.checkPermissions(parsed.data.brands);
  } catch (e) {
    // 미리보기는 기록으로 남기고 승인만 막는다. 게시는 아래에서 이 이유로 멈춘다.
    problems = [`허락 문을 돌리지 못했어요: ${e instanceof Error ? e.message : String(e)}`];
  }
  if (!problems.length) deps.out(`허락 문 통과 — 브랜드 ${parsed.data.brands.length}곳 모두 허락 기록이 있어요`);
  return { usage: [], problems, noBrands: false, brands: parsed.data.brands };
}

/** 미리보기 저장 경로용 시각(파일 이름에 쓸 수 있게 콜론과 점을 뺀다). */
const stamp = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d+/, "");

/**
 * --preview 본체. 인스타 API(prepare, publish)와 공개 버킷 업로드(upload)는 부르지 않는다.
 * 장과 caption.txt를 비공개 버킷 `<slug>-<번호>/<만든 시각>/`에 올리고, 장 지문과 허락 문 결과와 함께 편의 미리보기를 덮어쓴다.
 * 만든 시각이 바뀌므로 그 전 승인은 풀린다(관리자 화면 "장이 바뀌어 다시 봐야 해요").
 */
async function makePreview(
  args: CliArgs,
  deps: CliDeps,
  files: { name: string; bytes: Uint8Array }[],
  caption: string,
  gate: GateOutcome,
): Promise<number> {
  const { out } = deps;
  if (args.episode === undefined) {
    out("✗ 미리보기는 편에 붙어요. --episode <박람회 slug>:<번호>를 붙여 주세요");
    return 1;
  }
  if (!deps.preview) {
    out("✗ 이 실행에선 미리보기를 만들 수 없어요");
    return 1;
  }
  const preparedAt = deps.preview.now();
  const folder = `${toSlug(args.episode.replace(":", "-"))}/${stamp(preparedAt)}`;
  const slideSha256 = files.map((f) => sha256Hex(f.bytes));
  const slidePaths: string[] = [];
  for (const [i, f] of files.entries()) {
    const name = `${String(i + 1).padStart(2, "0")}.jpg`;
    slidePaths.push(await deps.preview.upload(`${folder}/${name}`, f.bytes, "image/jpeg"));
    if (deps.preview.thumbnail) await deps.preview.upload(`${folder}/thumb/${name}`, await deps.preview.thumbnail(f.bytes), "image/jpeg");
  }
  // Aside가 내려받을 캡션도 같은 폴더에 둔다. 승인 화면은 DB의 caption을 보여 준다(같은 글이다).
  await deps.preview.upload(`${folder}/caption.txt`, new TextEncoder().encode(caption), "text/plain; charset=utf-8");
  out(`비공개 저장소에 ${slidePaths.length}장${deps.preview.thumbnail ? "과 썸네일," : "과"} 캡션을 올렸어요 (${folder}/)`);

  const gateResult: PreviewGateResult = {
    checkedAt: preparedAt,
    noBrands: gate.noBrands,
    brands: gate.brands.map((b) => ({ participantId: b.participantId, ...(b.name ? { name: b.name } : {}) })),
    problems: gate.problems,
  };
  const saved = await deps.preview.save(args.episode, { slidePaths, caption, preparedAt, slideSha256, gateResult });
  if (!saved.ok) {
    out(`✗ 미리보기를 남기지 못했어요: ${saved.reason}`);
    return 1;
  }
  out(saved.line);
  if (gate.problems.length) {
    out(`! 허락 문에 걸린 곳이 ${gate.problems.length}건이라 관리자 승인 버튼은 꺼져 있어요`);
    for (const e of gate.problems) out(`  ! ${e}`);
  } else {
    out("관리자 > 카드뉴스에서 장을 다 보고 캡션을 끝까지 읽은 뒤 승인해 주세요. 인스타에는 아무것도 올리지 않았어요.");
  }
  return 0;
}
