/**
 * 브랜드에게 받은 자료(인스타 DM, 메일로 받은 소개 글과 사진) 인입 — 순수. 파일을 읽거나 DB에 쓰지 않는다.
 * 디스크 읽기와 운영 쓰기는 scripts/brand-received.ts가 한다. 결정 기록: docs/decisions/2026-12-04_부스-소개와-사진-받은-자료-먼저.md
 *
 * 2026-12-04 Ted: "브랜드에서 보내준게 있다면 브랜드에서 보내준걸로 하고 없다면 주최측에서 소개한 문구나 우리 자체적으로
 * 조사한 걸 토대로 Romi말투로 작성을 해줘야지". 사진도 브랜드가 보내 준 것(허락 받은 것) 먼저.
 *
 * 두 단계다.
 *   1. scan(디스크만): 브랜드 폴더의 소개.md를 읽어 받은 소개 글 후보, 허락 근거 문장, 받은 사진(해시와 크기)을
 *      manifest(brand-received.v1)로 낸다. 소개 글은 브랜드가 쓴 그대로만 쓴다 — 앞뒤 인사 줄만 걷고, 애매하면
 *      지어 다듬지 않고 review로 남긴다. manifest는 사람이 열어 고칠 수 있다(intro.text, intro.status "use").
 *   2. plan(운영 읽기): manifest를 운영 브랜드, 참가, 부스, 프로필 칸, 허락에 맞춰 무엇을 쓸지 정한다.
 *
 * 쓰는 것(--apply, 스크립트가 한다)
 *   - 소개: brand_profile_field intro를 artist_confirmed로. value { original: 보낸 글, display: 보낸 글 }, 출처 `brand-sent:…`.
 *     지금 칸이 비었거나 워커 칸(collected, ai_draft, stale)이면 바꾸고, 사람이 고친 칸(reviewed, artist_confirmed)이
 *     다르면 conflict로 남긴다. 주최 측 원문은 부스 소개(booth.description)와 brands.v1 파일에 그대로 있다.
 *   - 사진: brand_profile_field photos를 reviewed로(Storage brand-photos 버킷, 내용 해시 열쇠). 지금 칸이 비었거나
 *     주최 측 사진만 든 collected(brands.v1이 넣은 것)면 쓴다. 주최 측 사진은 booth.images로 계속 뒤에 나온다.
 *   - 허락: participant_permission을 granted + sent-photo로(아직 답 전 상태일 때만, 거절이나 철회는 건드리지 않는다).
 */
import { z } from "zod";
import { brandKeyIdentity, flatName, identityKeys } from "@/lib/exhibitor/identity";
import { BRAND_SENT_SOURCE_PREFIX } from "@/lib/brands/intro";
import { storageKey, needsResize, contentType } from "@/lib/brands/photo-intake";
import type { BrandContactStatus, ExhibitorGraph, ProfileField } from "@/lib/types";

export const RECEIVED_MANIFEST_VERSION = "brand-received.v1";

// ── 1. 소개.md 읽기 ───────────────────────────────────────────────────────────

export interface MdSection {
  heading: string;
  body: string;
}

export interface ParsedMd {
  title?: string;
  organizerNo?: number;
  instagram?: string;
  sections: MdSection[];
}

const nfc = (s: string) => s.normalize("NFC");

export function parseReceivedMd(raw: string): ParsedMd {
  const text = nfc(raw).replace(/\r\n?/g, "\n");
  const out: ParsedMd = { sections: [] };
  const title = text.match(/^#\s+(.+)$/m);
  if (title) out.title = title[1].replace(/\s*소개\s*$/, "").trim();
  const no = text.match(/주최 측 브랜드 번호:\s*(\d+)/);
  if (no) out.organizerNo = Number(no[1]);
  const ig = text.match(/^-\s*인스타:\s*@([A-Za-z0-9._]+)/m);
  if (ig) out.instagram = ig[1];
  const parts = text.split(/^##\s+/m).slice(1);
  for (const p of parts) {
    const nl = p.indexOf("\n");
    const heading = (nl < 0 ? p : p.slice(0, nl)).trim();
    const body = nl < 0 ? "" : p.slice(nl + 1).trim();
    out.sections.push({ heading, body });
  }
  return out;
}

/** 주최 측 글이거나 Roam이 가져온 글 — 브랜드가 보낸 소개가 아니다. */
const NOT_SENT_HEADING = /^(브랜드 소개|새해 추천 아이템|전시 소개|공식 페이지|홈페이지|인스타에서 가져온|상품 페이지|사진 사용 메모|감사 답장)/;
/** 받은 글 가운데 소개 글이라고 적어 둔 칸. */
const SENT_INTRO_HEADING = /^(받은 답장|받은 사진과|받은 메일|메일 원문)[^\n]*소개/;
const RAW_BLOCK_HEADING = /^(DM 원문|메일 원문)/;

/** 인사, 부탁, 감사처럼 소개 본문이 아닌 줄. 앞뒤에 붙은 것만 걷는다. */
const GREETING_LINE =
  /(전달\s*드립니다|전달드려요|소개\S*\s*전합니다|전해\s*드려요|여기\s*있습니다|좋은\s*(하루|저녁|주말)|^\[[^\]]*소개[^\]]*\]$|보내\s*드립니다|보내드려요|보내드릴게요|부탁\s*드립니다|부탁드려요|부탁드릴게요|잘 부탁|감사합니다|감사드립니다|고맙습니다|감사해요|죄송합니다|안녕하세요|적어\s*보았습니다|적어봤어요|말씀해\s*주세요|소개\s*글\s*(입니다|이에요|드립니다)|브랜드 소개(는|도)?\s*(아래|하단|이렇게|전달)|^ㅎ+$|^[!.~ㅎㅠㅜ\s]+$)/;
/** Roam이 적어 둔 메모 줄(→ 답장 보냄 등)과 시각 줄. */
const META_LINE = /^(\(.*\d{1,2}.*\)|→.*|\[사진[^\]]*\]|[-*]\s*(인스타|받은 사진|저장|메일)\s*:.*)$/;

export interface IntroCandidate {
  text: string;
  /** 어느 칸에서 꺼냈나(사람이 확인할 때 찾기 쉽게). */
  heading: string;
  /** use = 앞뒤 인사만 걷어 그대로 쓸 수 있음, review = 사람이 골라야 함(지어 다듬지 않는다). */
  status: "use" | "review";
  reasons: string[];
  /** 걷어 낸 앞뒤 줄. */
  removed: string[];
}

/** 소개 본문이 한 회차 안내나 연락처를 품고 있으면 그대로 내보내기 전에 사람이 본다. */
const REVIEW_PATTERNS: [RegExp, string][] = [
  [/@[A-Za-z0-9._]{2,}/, "인스타 아이디가 있어요"],
  [/https?:\/\/|www\./i, "링크가 있어요"],
  [/[\w.+-]+@[\w-]+\.[\w.]+/, "메일 주소가 있어요"],
  [/\d{2,4}-\d{3,4}-\d{4}/, "전화번호가 있어요"],
  [/새해\s*준비\s*상점|새해상점|N\.27|킨텍스|부스|이번\s*(행사|박람회|전시)|현장에서/, "이번 행사에만 맞는 말이 있어요"],
  [/\d{1,2}\s*[./월]\s*\d{1,2}\s*일?/, "날짜가 있어요"],
  [/(작가|제품|브랜드|팀)\s*소개\s*[:：]/, "칸 이름(작가소개: 등)이 섞여 있어요"],
  [/감사|부탁|죄송|ㅎㅎ|ㅠ/, "본문 가운데에 인사나 부탁이 남아 있어요"],
  [/원문\s*[:：]|아래와 같이|발췌/, "Roam 메모나 안내가 섞여 있어요"],
];

function cleanBlock(body: string): { lines: string[]; removed: string[] } {
  const removed: string[] = [];
  let lines = body.split("\n").map((l) => l.replace(/\s+$/, ""));
  // 시각 줄과 Roam 메모 줄은 어디에 있든 뺀다.
  lines = lines.filter((l) => {
    if (META_LINE.test(l.trim())) {
      removed.push(l.trim());
      return false;
    }
    return true;
  });
  // 긴 줄은 인사말이 섞여 있어도 본문일 수 있어 걷지 않는다(그 경우 본문 검사가 review로 돌린다).
  const isNoise = (l: string) => !l.trim() || (l.trim().length <= 90 && GREETING_LINE.test(l.trim()));
  while (lines.length && isNoise(lines[0])) {
    if (lines[0].trim()) removed.push(lines[0].trim());
    lines.shift();
  }
  while (lines.length && isNoise(lines[lines.length - 1])) {
    if (lines[lines.length - 1].trim()) removed.push(lines[lines.length - 1].trim());
    lines.pop();
  }
  return { lines, removed };
}

/** 따옴표로 감싼 본문("…")은 따옴표 안만. */
function unquote(text: string): { text: string; quoted: boolean } {
  const m = text.match(/^["“]([\s\S]+)["”]$/);
  return m ? { text: m[1].trim(), quoted: true } : { text, quoted: false };
}

/**
 * 받은 소개 글 후보 하나. 소개 칸이 여럿이면 마지막 것(가장 최근에 받은 것)을 쓴다.
 * 소개 칸 다음이 DM 원문이나 메일 원문이면 그 원문을, 아니면 그 칸 본문을 본문으로 본다.
 */
export function extractBrandIntro(sections: MdSection[]): IntroCandidate | null {
  let found: IntroCandidate | null = null;
  sections.forEach((s, i) => {
    if (NOT_SENT_HEADING.test(s.heading) || !SENT_INTRO_HEADING.test(s.heading)) return;
    const next = sections[i + 1];
    const useNext = !!next && RAW_BLOCK_HEADING.test(next.heading) && !/소개/.test(s.body.split("\n").slice(1).join("\n"));
    let body = useNext ? next.body : s.body;
    const reasons: string[] = [];
    // 칸 본문 첫 줄이 Roam이 쓴 설명("2026-11-26 … 받았어요.")이면 그 줄은 뺀다.
    const firstLine = body.split("\n")[0] ?? "";
    const removedHead: string[] = [];
    if (/^20\d{2}-\d{2}-\d{2}/.test(firstLine) || /받았어요|보냈어요|요청|:$/.test(firstLine)) {
      removedHead.push(firstLine.trim());
      body = body.split("\n").slice(1).join("\n");
    }
    // Roam이 이미지나 캡처에서 옮겨 적은 글은 브랜드가 글로 보낸 것과 다르다(공식 페이지 캡처일 수도 있다).
    if (removedHead.some((l) => /(이미지|캡처)\s*속\s*글|캡처/.test(l))) reasons.push("이미지나 캡처에서 옮겨 적은 글이에요(공식 페이지 글일 수 있어요)");
    const { lines, removed } = cleanBlock(body);
    const joined = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    const { text, quoted } = unquote(joined);
    if (quoted) reasons.push("따옴표 안만 꺼냈어요");
    if (!text) return;
    for (const [re, why] of REVIEW_PATTERNS) if (re.test(text)) reasons.push(why);
    if (text.length < 20) reasons.push("너무 짧아요");
    if (text.length > 1500) reasons.push("너무 길어요(1500자 넘음)");
    if (!/(다|요|니다|요\.|다\.)[.!~)\s]*$/.test(text.split("\n").filter(Boolean).at(-1) ?? "")) reasons.push("문장이 끝나지 않은 줄로 끝나요");
    const blocking = reasons.filter((r) => r !== "따옴표 안만 꺼냈어요");
    found = {
      text,
      heading: s.heading,
      status: blocking.length ? "review" : "use",
      reasons,
      removed: [...removedHead, ...removed],
    };
  });
  if (found) return found;
  // 소개 칸 제목은 없지만 Roam 메모 안에 `소개 글: "…"`로 옮겨 둔 경우. 메모 속 인용이라 늘 사람이 본다.
  for (const s of sections) {
    if (NOT_SENT_HEADING.test(s.heading) || !/^받은 (답장|사진|메일)/.test(s.heading)) continue;
    const m = s.body.match(/소개\s*글\s*[:：]\s*["“]([\s\S]+?)["”]\s*$/m);
    if (!m) continue;
    const text = m[1].replace(/^["“”]+|["“”]+$/g, "").trim();
    if (!text) continue;
    const reasons = ["Roam 메모 안에 옮겨 둔 소개 글이에요", ...REVIEW_PATTERNS.filter(([re]) => re.test(text)).map(([, why]) => why)];
    found = { text, heading: s.heading, status: "review", reasons, removed: [] };
  }
  return found;
}

// ── 사진과 허락 근거 ──────────────────────────────────────────────────────────

export type PhotoOrigin = "sent" | "fetched" | "mixed" | "none";

/** 사진 출처: 브랜드가 보낸 것(받은 사진, 받은 메일 첨부)인가, Roam이 가져온 것(인스타, 상품 페이지, 홈페이지)인가. */
export function photoOrigin(sections: MdSection[], photoCount: number): PhotoOrigin {
  if (photoCount === 0) return "none";
  const fetched = sections.some((s) => /가져온 사진/.test(s.heading));
  const sent = sections.some(
    (s) => /^받은 사진|^받은 메일|사진과/.test(s.heading) || (/^받은 답장/.test(s.heading) && /사진/.test(s.body)),
  );
  if (fetched && sent) return "mixed";
  if (fetched) return "fetched";
  return "sent";
}

/** 허락 근거로 인용할 문장(브랜드가 쓴 말). DM 원문, 메일 원문, 받은 사진 칸에서 찾는다. */
const PERMISSION_WORDS = /(자유롭게|활용|사용하셔도|사용하셔도|써\s*주셔도|쓰셔도|소개해\s*주시면|소개해주시면|소개해\s*주셔도|좋습니다|좋아요|물론|그럼요|괜찮|하셔도 됩니다|올려\s*주시면|첨부합니다|보내\s*드립니다|보내드려요|보내드립니다)/;
/** 조건이나 거절 — 있으면 사진을 쓰기 전에 사람이 본다. */
const RESTRICTION_WORDS: [RegExp, string][] = [
  [/거절/, "거절 기록이 있어요"],
  [/제외해\s*주|빼\s*주|내려\s*주|삭제|사용하지\s*말|쓰지\s*말/, "빼 달라거나 쓰지 말라는 말이 있어요"],
  [/게시\s*전|공유해\s*주시면\s*확인|확인해\s*보겠|미리보기\s*수정/, "게시 전 확인이나 수정 요청이 있어요"],
  [/출처를?\s*(이미지\s*안에|꼭|적어)/, "사진 출처를 밝혀 달라는 조건이 있어요"],
  [/다시 허락/, "허락이 바뀐 기록이 있어요(철회 뒤 다시 허락)"],
];

export function permissionEvidence(sections: MdSection[]): { quote: string | null; restrictions: string[] } {
  const raw = sections.filter((s) => RAW_BLOCK_HEADING.test(s.heading) || /^받은 (사진|답장|메일)/.test(s.heading));
  let quote: string | null = null;
  for (const s of raw) {
    for (const line of s.body.split("\n")) {
      const l = line.trim().replace(/^"|"$/g, "");
      if (!l || META_LINE.test(l) || /^20\d{2}-\d{2}-\d{2}/.test(l)) continue;
      if (PERMISSION_WORDS.test(l)) {
        quote = l.slice(0, 200);
        break;
      }
    }
    if (quote) break;
  }
  const all = sections.map((s) => `${s.heading}\n${s.body}`).join("\n");
  const restrictions = RESTRICTION_WORDS.filter(([re]) => re.test(all)).map(([, why]) => why);
  return { quote, restrictions };
}

// ── manifest ──────────────────────────────────────────────────────────────────

const photoSchema = z
  .object({
    file: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().positive(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    use: z.boolean(),
  })
  .strict();

const brandSchema = z
  .object({
    /** 주최 측 번호가 있으면 `ny-<번호>`(brands.v1 파일 키와 같음), 없으면 폴더 이름. */
    key: z.string().min(1),
    folder: z.string().min(1),
    name: z.string().min(1),
    instagram: z.string().optional(),
    organizerNo: z.number().int().positive().optional(),
    /** brands.v1 파일 키(`brands.v1:<slug>#ny-<번호>`) — 운영 exhibitor.metadata.brandKeys와 맞춘다. */
    brandKey: z.string().optional(),
    /** 인입 파일(data/intake/<slug>.json)에서 찾은 부스 코드. 운영 부스와 다시 맞춘다. */
    boothCode: z.string().optional(),
    intro: z
      .object({
        text: z.string().trim().min(1).max(4000),
        heading: z.string(),
        status: z.enum(["use", "review", "skip"]),
        reasons: z.array(z.string()),
        removed: z.array(z.string()),
      })
      .strict()
      .nullable(),
    photoOrigin: z.enum(["sent", "fetched", "mixed", "none"]),
    photos: z.array(photoSchema),
    permission: z
      .object({
        /** use = 받은 사진을 쓴다(허락 근거 있음), review = 사람이 봐야 함, none = 사진 없음 또는 거절. */
        status: z.enum(["use", "review", "none"]),
        quote: z.string().nullable(),
        restrictions: z.array(z.string()),
      })
      .strict(),
    notes: z.array(z.string()),
  })
  .strict();

export const receivedManifestSchema = z
  .object({
    version: z.literal(RECEIVED_MANIFEST_VERSION),
    exhibitionSlug: z.string().min(1),
    bucket: z.string().regex(/^[a-z0-9-]{3,63}$/),
    root: z.string().min(1),
    scannedAt: z.string(),
    brands: z.array(brandSchema),
  })
  .strict();
export type ReceivedManifest = z.infer<typeof receivedManifestSchema>;
export type ReceivedBrand = ReceivedManifest["brands"][number];

export interface ScanFolder {
  folder: string;
  md: string | null;
  photos: { file: string; sha256: string; bytes: number; width?: number; height?: number }[];
  otherFiles: string[];
}

export interface LocalRefs {
  /** brands.v1 파일의 브랜드(key ny-<번호>). */
  brands: { key: string; name: string; instagramUrl?: string }[];
  /** intake.v1 파일의 부스(로고나 사진 파일 이름의 NY<번호>로 맞춘다). */
  booths: { code: string; name: string; instagramUrl?: string; logoUrl?: string; images?: string[] }[];
}

/** 폴더 이름 "<부스 이름> - <인스타 아이디>"를 나눈다. */
export function splitFolder(folder: string): { name: string; handle?: string } {
  const m = nfc(folder).match(/^(.*\S)\s+-\s+([A-Za-z0-9._]+)$/);
  return m ? { name: m[1], handle: m[2].toLowerCase() } : { name: nfc(folder) };
}

/** 부스의 로고나 사진 파일 이름에 든 주최 측 번호(…/NY152_1.webp, …/logo/NY152.webp). */
export function organizerNoOfBooth(b: { logoUrl?: string; images?: string[] }): number | undefined {
  for (const u of [b.logoUrl, ...(b.images ?? [])]) {
    const m = u?.match(/\/NY(\d+)(?:_\d+)?\.\w+$/);
    if (m) return Number(m[1]);
  }
  return undefined;
}

export function scanToManifest(input: {
  exhibitionSlug: string;
  bucket: string;
  root: string;
  scannedAt: string;
  folders: ScanFolder[];
  local: LocalRefs;
}): ReceivedManifest {
  const brandByNo = new Map(input.local.brands.map((b) => [Number(b.key.replace(/^ny-/, "")), b]));
  const boothByNo = new Map<number, LocalRefs["booths"][number]>();
  for (const b of input.local.booths) {
    const n = organizerNoOfBooth(b);
    if (n !== undefined) boothByNo.set(n, b);
  }
  const brands: ReceivedBrand[] = input.folders.map((f) => {
    const md = f.md ? parseReceivedMd(f.md) : { sections: [] as MdSection[] } as ParsedMd;
    const { name: folderName, handle: folderHandle } = splitFolder(f.folder);
    const notes: string[] = [];
    if (!f.md) notes.push("소개.md가 없어요");
    for (const o of f.otherFiles) notes.push(`사진이 아닌 파일은 건너뛰어요: ${o}`);
    const instagram = folderHandle ?? md.instagram?.toLowerCase();
    if (folderHandle && md.instagram && folderHandle !== md.instagram.toLowerCase())
      notes.push(`폴더 인스타(@${folderHandle})와 소개.md 인스타(@${md.instagram})가 달라요`);
    const no = md.organizerNo;
    const localBrand = no !== undefined ? brandByNo.get(no) : undefined;
    const localBooth = no !== undefined ? boothByNo.get(no) : undefined;
    if (no !== undefined && !localBrand) notes.push(`brands.v1 파일에 ny-${no}가 없어요`);
    if (no === undefined) notes.push("주최 측 번호가 없어요 — 인스타나 이름으로만 맞춰요");

    const intro = extractBrandIntro(md.sections);
    const origin = photoOrigin(md.sections, f.photos.length);
    const ev = permissionEvidence(md.sections);
    const declined = md.sections.some((s) => /거절/.test(s.heading)) && !md.sections.some((s) => /허락/.test(s.heading));
    let permStatus: "use" | "review" | "none" = "none";
    if (f.photos.length && !declined) {
      if (origin !== "sent") {
        permStatus = "review";
        notes.push(origin === "fetched" ? "Roam이 가져온 사진이에요(브랜드가 보낸 사진이 아님)" : "보낸 사진과 가져온 사진이 섞여 있어요");
      } else if (ev.restrictions.length) permStatus = "review";
      else permStatus = "use";
      if (!ev.quote) notes.push("허락 문장을 못 찾았어요 — 사진을 보내 준 것을 허락으로 봐요");
    }
    if (declined) notes.push("거절 기록이 있어요");
    // 같은 사진을 두 번 받은 경우(내용 해시가 같음)와 Roam 메모가 "못 씀"이라고 적어 둔 사진(글 이미지, 캡처)은 고르지 않는다.
    const seenSha = new Set<string>();
    const mdText = f.md ? nfc(f.md) : "";
    const photos = f.photos.map((p) => {
      const esc = p.file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const unusable = new RegExp(`${esc}[^\\n.]{0,80}(못\\s*씀|못\\s*써|사진\\s*아님|글\\s*이미지|캡처)`).test(mdText);
      const dup = seenSha.has(p.sha256);
      seenSha.add(p.sha256);
      if (dup) notes.push(`${p.file}는 앞 사진과 같은 사진이라 빼요`);
      if (unusable) notes.push(`${p.file}는 메모에 카드용 사진이 아니라고 적혀 있어 빼요`);
      return { ...p, use: permStatus === "use" && !dup && !unusable };
    });
    return {
      key: no !== undefined ? `ny-${no}` : `folder:${nfc(f.folder)}`,
      folder: nfc(f.folder),
      name: localBrand?.name ?? md.title ?? folderName,
      ...(instagram ? { instagram } : {}),
      ...(no !== undefined ? { organizerNo: no } : {}),
      ...(localBrand ? { brandKey: `brands.v1:${input.exhibitionSlug}#${localBrand.key}` } : {}),
      ...(localBooth ? { boothCode: localBooth.code } : {}),
      intro: intro ?? null,
      photoOrigin: origin,
      photos,
      permission: { status: permStatus, quote: ev.quote, restrictions: ev.restrictions },
      notes,
    };
  });
  // 같은 주최 측 번호가 여러 폴더에 있으면(같은 브랜드 폴더가 두 개) 둘 다 사람이 본다.
  const byKey = new Map<string, number>();
  for (const b of brands) byKey.set(b.key, (byKey.get(b.key) ?? 0) + 1);
  for (const b of brands)
    if ((byKey.get(b.key) ?? 0) > 1) b.notes.push(`같은 브랜드 번호(${b.key}) 폴더가 여럿이에요 — 하나로 합쳐 주세요`);
  return {
    version: RECEIVED_MANIFEST_VERSION,
    exhibitionSlug: input.exhibitionSlug,
    bucket: input.bucket,
    root: input.root,
    scannedAt: input.scannedAt,
    brands,
  };
}

export interface ManifestSummary {
  folders: number;
  matchedLocal: number;
  unmatchedLocal: string[];
  introUse: number;
  introReview: number;
  photoBrandsUse: number;
  photosUse: number;
  photoBrandsReview: number;
  photoBrandsNone: number;
  duplicates: string[];
}

export function summarizeManifest(m: ReceivedManifest): ManifestSummary {
  const counts = new Map<string, number>();
  for (const b of m.brands) counts.set(b.key, (counts.get(b.key) ?? 0) + 1);
  return {
    folders: m.brands.length,
    matchedLocal: m.brands.filter((b) => b.brandKey).length,
    unmatchedLocal: m.brands.filter((b) => !b.brandKey).map((b) => b.folder),
    introUse: m.brands.filter((b) => b.intro?.status === "use").length,
    introReview: m.brands.filter((b) => b.intro?.status === "review").length,
    photoBrandsUse: m.brands.filter((b) => b.permission.status === "use" && b.photos.some((p) => p.use)).length,
    photosUse: m.brands.reduce((n, b) => n + b.photos.filter((p) => p.use).length, 0),
    photoBrandsReview: m.brands.filter((b) => b.permission.status === "review").length,
    photoBrandsNone: m.brands.filter((b) => b.photos.length > 0 && b.permission.status === "none").length,
    duplicates: [...counts].filter(([, n]) => n > 1).map(([k]) => k),
  };
}

// ── 2. 운영과 맞춘 계획 ───────────────────────────────────────────────────────

export interface PlanInput {
  manifest: ReceivedManifest;
  graph: ExhibitorGraph;
  exhibitionId: string | null;
  /** 그 행사 부스(코드, 로고, 사진). */
  booths: { id: string; code: string; logoUrl?: string; images?: string[] }[];
  /** 맞춘 브랜드들의 프로필 칸(intro, photos). */
  fields: ProfileField[];
  /** 참가 id → 지금 허락. */
  permissions: Record<string, { status: BrandContactStatus; allowedUse: string[] }>;
  /** `<folder>/<file>`(NFC) → 디스크에서 다시 잰 값. */
  disk: Map<string, { sha256: string; bytes: number }>;
  publicUrl: (key: string) => string;
  /** 디스크에서 소개.md를 찾은 경로(출처 문자열에 남긴다). */
  evidenceBase: string;
}

export type MatchedBy = "booth" | "brandKey" | "instagram" | "name";

export interface ReceivedPlan {
  key: string;
  folder: string;
  name: string;
  exhibitorId: string | null;
  participantId: string | null;
  boothId: string | null;
  matchedBy: MatchedBy[];
  intro: {
    action: "write" | "same" | "conflict" | "review" | "none";
    text?: string;
    current?: { status: string; display?: string };
    expected: Pick<ProfileField, "status" | "updatedAt"> | null;
  };
  photos: {
    action: "fill" | "replace-organizer" | "same" | "conflict" | "review" | "none";
    uploads: { file: string; key: string; url: string; contentType: string; bytes: number; resize: boolean }[];
    value: { path: string; scope: string }[];
    expected: Pick<ProfileField, "status" | "updatedAt"> | null;
  };
  permission: {
    action: "write" | "extend" | "same" | "conflict" | "no-participant" | "none";
    current?: { status: string; allowedUse: string[] };
    patch?: { status: "granted"; allowedUse: string[]; reply: string; photoSource: string; textSource?: string; notes: string };
  };
  errors: string[];
  warnings: string[];
}

const PHOTO_SCOPE = "브랜드가 DM이나 메일로 보내 준 사진(sent-photo). 2026-12-04 Ted 결정으로 부스 화면에 주최 측 사진보다 먼저 보여요";
const PHOTO_TOKENS = ["account-photo", "sent-photo"];
const OPEN_STATUSES = new Set(["not-sent", "sent", "read", "replied", "no-reply"]);

/** 주최 측 사진만 든 사진 칸(brands.v1이 넣은 /booths/… 경로, collected). 바꿔도 booth.images로 남는다. */
export function isOrganizerPhotosField(f: Pick<ProfileField, "status" | "value">): boolean {
  if (f.status !== "collected" || !Array.isArray(f.value) || f.value.length === 0) return false;
  return f.value.every((it) => typeof (it as { path?: unknown })?.path === "string" && (it as { path: string }).path.startsWith("/booths/"));
}

export function planReceivedIntake(input: PlanInput): ReceivedPlan[] {
  const { manifest, graph, exhibitionId } = input;
  const slug = manifest.exhibitionSlug;
  const participantsHere = graph.participants.filter((p) => p.exhibitionId === exhibitionId);
  const participantOf = new Map(participantsHere.map((p) => [p.exhibitorId, p]));
  const primaryByBooth = new Map(graph.assignments.filter((a) => a.role === "primary").map((a) => [a.boothId, a.participantId]));
  const participantById = new Map(graph.participants.map((p) => [p.id, p]));
  const boothByNo = new Map<number, PlanInput["booths"][number]>();
  for (const b of input.booths) {
    const n = organizerNoOfBooth(b);
    if (n !== undefined) boothByNo.set(n, b);
  }
  const boothByCode = new Map(input.booths.map((b) => [b.code, b]));
  const exByKey = new Map<string, Set<string>>();
  for (const ex of graph.exhibitors)
    for (const k of [...identityKeys(ex), ...(ex.brandKeys ?? []).map(brandKeyIdentity)])
      (exByKey.get(k) ?? exByKey.set(k, new Set()).get(k)!).add(ex.id);
  const fieldById = new Map(input.fields.map((f) => [f.id, f]));

  return manifest.brands.map((b): ReceivedPlan => {
    const errors: string[] = [];
    const warnings: string[] = [...b.notes];
    const votes = new Map<string, MatchedBy[]>();
    const vote = (exId: string | undefined, by: MatchedBy) => {
      if (exId) votes.set(exId, [...(votes.get(exId) ?? []), by]);
    };
    // 1) 부스: 주최 측 번호가 든 로고나 사진 파일 → 대표 참가 → 브랜드. 번호가 없으면 인입 파일의 부스 코드.
    let booth = b.organizerNo !== undefined ? boothByNo.get(b.organizerNo) : undefined;
    if (!booth && b.boothCode) booth = boothByCode.get(b.boothCode);
    if (booth && b.boothCode && booth.code !== b.boothCode) warnings.push(`인입 파일 부스 코드(${b.boothCode})와 운영 부스 코드(${booth.code})가 달라요`);
    const viaBooth = booth ? participantById.get(primaryByBooth.get(booth.id) ?? "") : undefined;
    vote(viaBooth?.exhibitorId, "booth");
    // 2) brands.v1 파일 키
    if (b.brandKey) for (const id of exByKey.get(brandKeyIdentity(b.brandKey)) ?? []) if (participantOf.has(id)) vote(id, "brandKey");
    // 3) 인스타
    if (b.instagram)
      for (const k of identityKeys({ instagramUrl: `https://www.instagram.com/${b.instagram}/` }))
        for (const id of exByKey.get(k) ?? []) if (participantOf.has(id)) vote(id, "instagram");
    // 4) 이름 — 이름만 같으면 사람이 본다(CLAUDE.md 참가사 규칙). 쓰지 않는다.
    if (votes.size === 0) {
      const key = flatName(b.name);
      const byName = participantsHere.filter((p) => [p.displayName, ...(p.aliases ?? [])].some((n) => flatName(n) === key));
      for (const p of byName) vote(p.exhibitorId, "name");
    }
    let exhibitorId: string | null = null;
    let matchedBy: MatchedBy[] = [];
    if (votes.size > 1) errors.push(`맞는 브랜드가 여럿이에요: ${[...votes].map(([id, by]) => `${id}(${by.join("+")})`).join(", ")}`);
    else if (votes.size === 1) {
      [[exhibitorId, matchedBy]] = [...votes] as [string, MatchedBy[]][];
      if (matchedBy.every((m) => m === "name")) {
        errors.push("이름만 같아요 — 사람이 확인한 뒤 manifest에 인스타나 번호를 적어 주세요");
        exhibitorId = null;
      }
    } else errors.push(exhibitionId ? "운영에서 이 행사 참가 브랜드를 찾지 못했어요" : "운영에 행사가 없어요");

    const participant = exhibitorId ? participantOf.get(exhibitorId) : undefined;
    const participantId = participant?.id ?? null;
    if (exhibitorId && !participantId) errors.push("이 행사 참가 사실이 없어요");

    const empty: ReceivedPlan = {
      key: b.key,
      folder: b.folder,
      name: b.name,
      exhibitorId,
      participantId,
      boothId: booth?.id ?? null,
      matchedBy,
      intro: { action: "none", expected: null },
      photos: { action: "none", uploads: [], value: [], expected: null },
      permission: { action: "none" },
      errors,
      warnings,
    };
    if (errors.length || !exhibitorId) return empty;

    // ── 소개 ──
    const introField = fieldById.get(`ex:${exhibitorId}:intro`);
    const curDisplay = (introField?.value as { display?: string } | undefined)?.display;
    const introCur = introField ? { status: introField.status, ...(curDisplay ? { display: curDisplay } : {}) } : undefined;
    const introExpected = introField ? { status: introField.status, updatedAt: introField.updatedAt } : null;
    let intro: ReceivedPlan["intro"] = { action: "none", expected: introExpected, ...(introCur ? { current: introCur } : {}) };
    if (b.intro && b.intro.status === "review") intro = { ...intro, action: "review", text: b.intro.text };
    else if (b.intro && b.intro.status === "use") {
      const text = b.intro.text.trim();
      if (!introField || ["collected", "ai_draft", "stale"].includes(introField.status)) intro = { ...intro, action: "write", text };
      else if (curDisplay?.trim() === text) intro = { ...intro, action: "same", text };
      else intro = { ...intro, action: "conflict", text };
    }

    // ── 허락 ──
    const curPerm = participantId ? input.permissions[participantId] : undefined;
    const chosen = b.photos.filter((p) => p.use);
    let permission: ReceivedPlan["permission"] = { action: "none" };
    const wantsPhotos = b.permission.status === "use" && chosen.length > 0;
    if (wantsPhotos) {
      const patch = {
        status: "granted" as const,
        allowedUse: [...new Set([...(curPerm?.allowedUse ?? []), "sent-photo"])],
        reply: (b.permission.quote ?? "사진을 보내 줌(허락 문장 없음)").slice(0, 1000),
        photoSource: `${input.evidenceBase}/${b.folder}`.slice(0, 1000),
        notes: `brand-received.v1(${slug})에서 옮김. ${b.permission.quote ? `브랜드 말: "${b.permission.quote}"` : ""}`.trim().slice(0, 4000),
      };
      if (!participantId) permission = { action: "no-participant" };
      else if (!curPerm || OPEN_STATUSES.has(curPerm.status)) permission = { action: "write", patch, ...(curPerm ? { current: curPerm } : {}) };
      else if ((curPerm.status === "granted" || curPerm.status === "partial") && curPerm.allowedUse.some((u) => PHOTO_TOKENS.includes(u)))
        permission = { action: "same", current: curPerm };
      else if (curPerm.status === "granted" || curPerm.status === "partial")
        permission = { action: "extend", current: curPerm, patch: { ...patch, status: "granted" } };
      else permission = { action: "conflict", current: curPerm };
    }

    // ── 사진 ──
    let photos: ReceivedPlan["photos"] = { action: "none", uploads: [], value: [], expected: null };
    if (b.permission.status === "review" && b.photos.length) photos = { ...photos, action: "review" };
    if (wantsPhotos) {
      for (const p of chosen) {
        const d = input.disk.get(nfc(`${b.folder}/${p.file}`));
        if (!d) errors.push(`디스크에 없어요: ${p.file}`);
        else if (d.sha256 !== p.sha256 || d.bytes !== p.bytes) errors.push(`해시나 크기가 manifest와 달라요: ${p.file}`);
      }
      if (chosen.length > 20) errors.push("사진 칸은 20장까지예요");
      const uploads = chosen.map((p) => {
        const key = storageKey(slug, exhibitorId!, p);
        const resize = needsResize(p);
        return { file: p.file, key, url: input.publicUrl(key), contentType: resize ? "image/jpeg" : contentType(p.file), bytes: p.bytes, resize };
      });
      const value = uploads.map((u) => ({ path: u.url, scope: PHOTO_SCOPE }));
      const cur = fieldById.get(`ex:${exhibitorId}:photos`);
      const expected = cur ? { status: cur.status, updatedAt: cur.updatedAt } : null;
      const curEmpty = !cur || !Array.isArray(cur.value) || cur.value.length === 0;
      const action: ReceivedPlan["photos"]["action"] = curEmpty
        ? "fill"
        : isOrganizerPhotosField(cur!)
          ? "replace-organizer"
          : JSON.stringify(cur!.value) === JSON.stringify(value) && cur!.status === "reviewed"
            ? "same"
            : "conflict";
      photos = { action, uploads, value, expected };
      // 허락이 서지 않으면 사진 칸만 써도 화면에 안 나온다(booth-photos.ts). 그때는 사진도 쓰지 않는다.
      if (permission.action === "conflict" || permission.action === "no-participant") {
        warnings.push(`허락이 ${permission.action}이라 사진은 쓰지 않아요`);
        photos = { ...photos, action: "conflict" };
      }
    }
    if (errors.length)
      return { ...empty, errors, warnings, intro: { action: "none", expected: introExpected }, photos: { action: "none", uploads: [], value: [], expected: null } };
    return { ...empty, intro, photos, permission, errors, warnings };
  });
}

/** 출처 문자열(브랜드가 보낸 소개, 사진). `brand-sent:<채널>/<행사>/<폴더>/소개.md`. */
export function brandSentSource(slug: string, folder: string): string {
  return `${BRAND_SENT_SOURCE_PREFIX}instagram-dm/${slug}/${nfc(folder)}/소개.md`;
}

export function summarizePlan(plans: ReceivedPlan[]) {
  const count = (f: (p: ReceivedPlan) => string) => {
    const m: Record<string, number> = {};
    for (const p of plans) m[f(p)] = (m[f(p)] ?? 0) + 1;
    return m;
  };
  return {
    brands: plans.length,
    matched: plans.filter((p) => p.exhibitorId).length,
    errors: plans.filter((p) => p.errors.length).length,
    intro: count((p) => p.intro.action),
    photos: count((p) => p.photos.action),
    permission: count((p) => p.permission.action),
    photosToUpload: plans.reduce((n, p) => n + (["fill", "replace-organizer"].includes(p.photos.action) ? p.photos.uploads.length : 0), 0),
  };
}
