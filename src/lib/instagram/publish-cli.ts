import { countHashtags, isJpeg, validateCarousel, IG_LIMITS } from "./publish";
import { featuredBrandsSchema, type FeaturedBrand } from "./permission-gate";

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
  yes: boolean;
  /** 카드뉴스 편(0084) `<박람회 slug>:<번호>`. 실제 게시가 끝나면 그 편을 올림으로 표시한다. */
  episode?: string;
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { publish: false, check: false, yes: false, noBrands: false };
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
  publish(input: { imageUrls: string[]; caption: string; locationId?: string }): Promise<{ mediaId: string; permalink?: string }>;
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
    check(ref: string): Promise<{ ok: true; label: string } | { ok: false; reason: string }>;
    markPosted(ref: string, res: { mediaId: string; permalink?: string }): Promise<{ ok: true; line: string } | { ok: false; reason: string }>;
  };
}

const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;

/** 저장 경로용 슬러그 — 영문·숫자·하이픈만. 한글 폴더명이면 post로. */
export function toSlug(s: string): string {
  const slug = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "post";
}

/** 성공하면 0, 멈추면 1(검사 실패·취소). 예외는 호출자가 받는다. */
export async function runPublishCli(argv: string[], deps: CliDeps): Promise<number> {
  const args = parseArgs(argv);
  const { out } = deps;
  if (!args.dir || !args.caption) {
    out("사용법: npm run ig:publish -- --dir <이미지 폴더> --caption <캡션.txt> (--brands <브랜드.json> | --no-brands) [--location-id <id>] [--slug <이름>] [--episode <박람회 slug>:<번호>] [--check | --publish] [--yes]");
    return 1;
  }
  if (args.check && args.publish) {
    out("--check와 --publish는 같이 쓸 수 없어요. 확인만 하려면 --check, 게시하려면 --publish를 붙여 주세요");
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

  const errors = validateCarousel({ imageCount: files.length, caption });
  const notJpeg = files.filter((f) => !isJpeg(f.bytes)).map((f) => f.name);
  if (notJpeg.length) {
    // sharp가 의존성에 없어 변환하지 않는다. Figma 내보내기에서 JPG를 고르면 된다.
    errors.push(`JPEG가 아닌 파일: ${notJpeg.join(", ")} — Figma에서 JPG로 내보내 주세요 (Instagram API는 JPEG만 받아요)`);
  }
  if (errors.length) {
    for (const e of errors) out(`✗ ${e}`);
    return 1;
  }

  // 허락 문 — 드라이런에서도 본다(드라이런이 통과했는데 게시에서 막히면 헷갈린다).
  const gate = await permissionGate(args, deps);
  if (gate.length) {
    out("✗ 허락 문에서 멈췄어요");
    for (const e of gate) out(`  ✗ ${e}`);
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
  }

  if (!args.publish && !args.check) {
    out("드라이런이라 아무것도 올리지 않았어요. 실제 API로 확인하려면 --check, 게시하려면 --publish를 붙여 주세요.");
    return 0;
  }
  // --check는 공개되지 않으니 확인을 묻지 않는다(이미지는 Storage 공개 버킷에는 올라간다).
  if (args.publish && !args.yes && !(await deps.confirm("이대로 인스타에 게시할까요? 게시하면 바로 공개돼요 (y/N) "))) {
    out("취소했어요.");
    return 1;
  }

  const prefix = `${deps.today()}-${toSlug(args.slug ?? args.dir.split("/").filter(Boolean).pop() ?? "")}`;
  const imageUrls: string[] = [];
  for (const [i, f] of files.entries()) {
    imageUrls.push(await deps.upload(`${prefix}/${String(i + 1).padStart(2, "0")}.jpg`, f.bytes));
  }
  out(`이미지 업로드 ${imageUrls.length}장 (${prefix}/)`);

  if (args.check) {
    const prep = await deps.prepare({ imageUrls, caption, locationId: args.locationId });
    out(`확인 끝. ${prep.itemCount}장 캐러셀을 게시할 수 있어요(컨테이너 ${prep.creationId}). 게시하지 않았고, 컨테이너는 24시간 뒤 사라져요.`);
    return 0;
  }

  const res = await deps.publish({ imageUrls, caption, locationId: args.locationId });
  out(`게시했어요: ${res.permalink ?? `media ${res.mediaId}`}`);
  if (args.episode !== undefined && deps.episode) {
    // 게시는 이미 됐다. 표시에 실패해도 게시를 실패로 돌리지 않고 어드민에서 누르라고 알린다.
    const marked = await deps.episode.markPosted(args.episode, res);
    out(marked.ok ? marked.line : `! 편을 올림으로 표시하지 못했어요: ${marked.reason}. 어드민 할 일 > 카드뉴스에서 눌러 주세요`);
  } else {
    // 편 없이 올린 게시물은 성과가 행사에 붙지 않는다. 다음 수집(매일 13시 30분) 뒤 어드민에서 이을 수 있다.
    out("--episode 없이 올려서 카드뉴스 편과 잇지 않았어요. 다음 날 수집 뒤 관리자 > 콘텐츠에서 편을 골라 인스타 게시물 잇기로 이어 주세요");
  }
  return 0;
}

/** 게시물의 브랜드를 읽어 허락 문을 돌린다. 막는 이유 목록(해요체)을 돌려준다. */
async function permissionGate(args: CliArgs, deps: CliDeps): Promise<string[]> {
  if (args.brands && args.noBrands) return ["--brands와 --no-brands는 같이 쓸 수 없어요"];
  if (args.noBrands) {
    deps.out("브랜드 없음(--no-brands) — 허락 문을 건너뛰어요");
    return [];
  }
  if (!args.brands)
    return [
      "게시물에 나온 브랜드를 --brands <파일>로 알려 주세요. 브랜드가 하나도 안 나오면 --no-brands를 붙여요",
    ];
  let raw: unknown;
  try {
    raw = JSON.parse(await deps.readText(args.brands));
  } catch {
    return [`브랜드 파일을 읽지 못했어요: ${args.brands}`];
  }
  const parsed = featuredBrandsSchema.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.map((i) => `브랜드 파일 형식이 맞지 않아요: ${i.path.join(".") || "파일"} ${i.message}`);
  const reasons = await deps.checkPermissions(parsed.data.brands);
  if (!reasons.length) deps.out(`허락 문 통과 — 브랜드 ${parsed.data.brands.length}곳 모두 허락 기록이 있어요`);
  return reasons;
}
