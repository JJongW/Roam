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
 *
 * 가져온 사진, 서비스만(mode "service-only", 2026-12-09, Ted 12-08 기준 "서비스의 사진과 소개는 허락과 상관없이 들어가고,
 * 허락과 연락 기록은 인스타 카드뉴스 게시에만"):
 *   - 소개.md에 "## 가져온 사진"(또는 사진 없음)과 "## 공식 페이지 원문"이 있고 브랜드에게 받은 칸이 없는 폴더.
 *   - 사진: Roam이 공개 페이지에서 받은 사진을 Storage에 올리고 photos 칸(reviewed)에 쓴다. 사진마다 원본 주소(source)를
 *     sources.md 표에서 읽어 남긴다. 원본 주소가 없는 사진은 고르지 않는다.
 *   - 소개: "## Roam 부스 요약"을 display, "## 공식 페이지 원문"을 original로 intro 칸(reviewed)에. 어드민 "공식 소개"와
 *     같은 말투 게이트(tone-gate.ts mode intro)를 돌려 결과를 값에 같이 두고, 게이트가 걸리면 쓰지 않고 review로 멈춘다.
 *   - participant_permission과 VOC는 쓰지도 바꾸지도 않는다. 인스타 게시 허락 문(lib/instagram/permission-gate.ts)은
 *     허락 기록만 보므로 이 사진은 게시 허락이 되지 않는다.
 */
import { z } from "zod";
import { brandKeyIdentity, flatName, identityKeys } from "@/lib/exhibitor/identity";
import { BRAND_SENT_SOURCE_PREFIX } from "@/lib/brands/intro";
import { storageKey, needsResize, contentType } from "@/lib/brands/photo-intake";
import { checkToneConversion } from "@/lib/brands/tone-gate";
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
  /** 주최 측 번호가 없는 행사(홈테이블데코 등)의 부스 번호. 머리의 "키: 부스 DB113"이나 "- 부스 위치: 코엑스 D홀 DB113" 줄에서 읽는다. */
  boothCode?: string;
  sections: MdSection[];
}

/**
 * 소개.md 머리 줄에서 부스 번호를 읽는다. 홈테이블데코페어처럼 주최 측 브랜드 번호가 없는 행사는 brands.v1 키나 인스타로만 맞춰
 * 왔는데, D홀처럼 brands.v1에 없는 부스와 운영 인스타가 비어 있는 부스는 그 두 길로 못 맞춘다(12-17 드라이런 22곳). 부스 번호는
 * 운영 부스 code와 바로 맞으니 Aside 폴더가 "키: 부스 <번호>"를 적는다(12-17). 예전 폴더의 "- 부스 위치: 코엑스 D홀 DF118",
 * "- 부스: CG130 (…)" 줄도 같이 읽는다. 본문 안 "부스"는 읽지 않는다(글머리 줄과 "키:" 줄만).
 */
export function parseBoothCode(text: string): string | undefined {
  const code = "([A-Z]{1,2}\\d{3})(?![\\d])";
  const m =
    text.match(new RegExp(`^\\s*(?:-\\s*)?키:\\s*부스\\s*(?:코엑스\\s*[A-Z]홀\\s*)?${code}`, "m")) ??
    text.match(new RegExp(`^-\\s*[^\\n:]{0,30}부스(?:\\s*위치)?:\\s*(?:코엑스\\s*[A-Z]홀\\s*)?${code}`, "m"));
  return m?.[1];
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
  const code = parseBoothCode(text);
  if (code) out.boothCode = code;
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

// ── 받은 답장 칸 안의 소개 글(2026-12-09) ─────────────────────────────────────
//
// 홈테이블데코처럼 브랜드가 DM으로 보낸 소개 글을 `## 받은 답장 (시각)` 제목 아래 그대로 둔 폴더가 많다(제목에 "소개"가 없다).
// 그 칸에는 인사, 허락 말, 사진 메모, 일정 이야기도 같이 있다. 그래서 줄을 셋으로 가른다.
//   - Roam 메모 줄: 괄호 메모, 목록 줄(- 1.jpg …), 소제목, 화살표, 시각만 있는 줄 → 소개가 아니다.
//   - 잡담 줄(90자 이하): 인사, 감사, 부탁, 사진 이야기, 물음 → 소개가 아니다.
//   - 나머지 본문 줄: 메모나 잡담 줄로 끊기지 않고 이어진 덩어리 하나를 후보로 본다.
// 자기소개 덩어리(브랜드, 작업, 만듭니다 …)가 딱 하나이고, 다른 긴 본문이 없고, 본문 검사(REVIEW_PATTERNS와
// 행사 이야기, 물음)를 넘을 때만 use다. 그 밖에는 review로 멈춘다(지어 다듬지 않는다, 브랜드가 쓴 그대로만).
// 소개 칸 제목이 있는 폴더(extractBrandIntro가 잡는 것)는 이 길로 오지 않는다.

const REPLY_HEADING = /^받은 (답장|메일)/;
/** 답장 칸 안의 Roam 메모 줄. */
const REPLY_MEMO_LINE =
  /^(\(.*|\[.*\]$|[-*+•]\s|#{3,}\s|→|-{3,}$|20\d{2}-\d{2}-\d{2}|.*(Roam 인스타|받았어요|보냈어요|저장했어요|\bAside\b|\bTed\b)|\d{1,2}:\d{1,2}x?\S*(\s.*)?$|(사진|첨부|로고|서명|보낸 사람|연락)\s*[:：(]|소개\s*글\S*\s*(은|는)?\s*(아직|없|따로)|이미지 속 글)/;
/** 답장 칸 안의 잡담 줄(짧은 줄만). 인사, 감사, 부탁, 사진과 카드 이야기, 물음. */
const REPLY_CHATTER_LINE =
  /(^(아하|앗|아\s|넵|네네)|안녕하세요|감사|고맙|죄송|부탁|보내\s*드|보내드|전달\s*드|전달드|전송|드릴게요|드려요|첨부|사진|이미지|티켓|입장권|초대|연락|말씀|필요하|회신|포스팅|게시|공유|카드뉴스|정도면|이런 식|이렇게|괜찮|잠시만|^넵|^네[\s!.,~]|^네$|되세요|소개\s*(해|하)\s*주|소개\s*글|소개글|소개\s*문구|소개 내용|번부터|\?|ㅎㅎ|ㅠ|\^\^|hello|thank|picture|image|e-?mail|^[!.~ㅎㅠㅜ:)\s]+$)/i;
/** 자기소개로 읽히는 말. 이게 없으면 소개 덩어리로 보지 않는다. */
const SELF_INTRO = /(브랜드|스튜디오|공방|작가|작품|작업했|만듭니다|만들어요|만드는|빚습니다|선보입니다|선보이는|제안합니다|제안하는|소개하는|탐구합니다|지향합니다|\bbrand\b|\bstudio\b|founded)/i;
/** 답장에서 꺼낸 글에만 더 보는 것(행사 이야기, 물음, 카드와 사진 이야기, 영어 문장). */
const REPLY_REVIEW_PATTERNS: [RegExp, string][] = [
  [/페어|코엑스|박람회|선보일\s*예정|만나\s*보세요|놀러/, "이번 행사에만 맞는 말이 있어요"],
  [/\?/, "묻는 말이 있어요"],
  [/카드뉴스|포스팅|게시|사진|이미지|올려\s*주/, "카드나 사진 이야기가 섞여 있어요"],
  [/[A-Za-z]{3,}(\s+[A-Za-z]{2,}){5,}/, "영어 문장이 있어요"],
  [/\.{3}|…|이구요|거든요|[~]\s*$/m, "말하듯 쓴 줄이 섞여 있어요"],
  [/^\s*[*•]/m, "목록으로 쓴 글이에요"],
  [/^\s*>/m, "인용 표시(>)가 있어요"],
];
/** 이미지나 캡처에서 Roam이 옮겨 적은 글(브랜드가 글로 보낸 것과 다르다, 공식 페이지 캡처일 수 있다). */
const TRANSCRIBED = /캡처|이미지\s*(속|에서)|옮겨\s*적/;

interface ReplySegment {
  heading: string;
  text: string;
  /** 이 덩어리 바로 앞뒤(빈 줄 없이 붙은)에서 뺀 줄. 긴 줄이면 소개 일부를 뺐을 수 있어 사람이 본다. */
  touching: string[];
  /** 같은 칸 안 이 덩어리 앞에 이미지나 캡처에서 옮겨 적었다는 메모가 있었나. */
  transcribed: boolean;
}

function replySegments(s: MdSection): { segments: ReplySegment[]; removed: string[] } {
  const segments: ReplySegment[] = [];
  const removed: string[] = [];
  let cur: string[] = [];
  let before: string | null = null; // 덩어리 바로 앞에서 뺀 줄(빈 줄이 끼면 비운다)
  let transcribed = false;
  const flush = (after: string | null) => {
    const text = cur.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text) {
      const touching = [before, cur.at(-1) === "" ? null : after].filter((x): x is string => !!x);
      segments.push({ heading: s.heading, text, touching, transcribed });
    }
    cur = [];
  };
  for (const raw of s.body.split("\n")) {
    const t = raw.trim();
    if (!t) {
      if (cur.length) cur.push("");
      else before = null;
      continue;
    }
    if (REPLY_MEMO_LINE.test(t) || (t.length <= 90 && REPLY_CHATTER_LINE.test(t))) {
      removed.push(t);
      flush(t);
      before = t;
      if (TRANSCRIBED.test(t)) transcribed = true;
      continue;
    }
    cur.push(t);
  }
  flush(null);
  return { segments, removed };
}

/**
 * 받은 답장(받은 메일) 칸 본문에서 브랜드 소개 글 후보. 소개 칸 제목이 없는 폴더에만 쓴다.
 * `names`는 브랜드 이름, 폴더 이름, 인스타 아이디(자기소개인지 볼 때 같이 본다).
 */
export function extractReplyIntro(sections: MdSection[], names: string[] = []): IntroCandidate | null {
  const replies = sections.filter((s) => REPLY_HEADING.test(s.heading) && !NOT_SENT_HEADING.test(s.heading));
  if (!replies.length) return null;
  const flat = (x: string) => x.toLowerCase().replace(/[^0-9a-z가-힣]/g, "");
  const keys = [...new Set(names.map(flat).filter((k) => k.length >= 2))];
  const isIntroLike = (text: string) => {
    if (text.length < 20) return false;
    if (SELF_INTRO.test(text)) return true;
    const f = flat(text);
    return keys.some((k) => f.includes(k)) && /(니다|이에요|예요|해요)[.!~\s]*$/.test(text);
  };
  const all: ReplySegment[] = [];
  const removedBy = new Map<string, string[]>();
  for (const s of replies) {
    const { segments, removed } = replySegments(s);
    all.push(...segments);
    removedBy.set(s.heading, removed);
  }
  const intros = all.filter((x) => isIntroLike(x.text));
  const others = all.filter((x) => !isIntroLike(x.text) && x.text.length >= 40);
  const pick = intros.at(-1) ?? [...others].sort((a, b) => b.text.length - a.text.length)[0];
  if (!pick) return null;

  const reasons: string[] = ["받은 답장 칸에서 골라낸 글이에요"];
  if (!intros.length) reasons.push("소개 글인지 알 수 없어요");
  if (intros.length > 1) reasons.push(`소개 같은 글이 ${intros.length}곳에 있어요`);
  if (intros.length && others.length) reasons.push("답장에 소개인지 가르기 어려운 글이 더 있어요");
  if (pick.transcribed) reasons.push("이미지나 캡처에서 옮겨 적은 글이에요(공식 페이지 글일 수 있어요)");
  if (pick.touching.some((l) => l.length >= 40 && !META_LINE.test(l) && !/^[-*+•(]|^#{3,}/.test(l)))
    reasons.push("소개 글 바로 옆의 긴 줄을 뺐어요(소개 일부일 수 있어요)");
  const { text, quoted } = unquote(pick.text);
  if (quoted) reasons.push("따옴표 안만 꺼냈어요");
  for (const [re, why] of [...REVIEW_PATTERNS, ...REPLY_REVIEW_PATTERNS]) if (re.test(text)) reasons.push(why);
  if (text.length < 20) reasons.push("너무 짧아요");
  if (text.length > 1500) reasons.push("너무 길어요(1500자 넘음)");
  if (!/(다|요|니다|요\.|다\.)[.!~)\s]*$/.test(text.split("\n").filter(Boolean).at(-1) ?? "")) reasons.push("문장이 끝나지 않은 줄로 끝나요");
  const info = new Set(["받은 답장 칸에서 골라낸 글이에요", "따옴표 안만 꺼냈어요"]);
  const blocking = reasons.filter((r) => !info.has(r));
  return {
    text,
    heading: pick.heading,
    status: blocking.length ? "review" : "use",
    reasons: [...new Set(reasons)],
    removed: removedBy.get(pick.heading) ?? [],
  };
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

// ── 가져온 사진, 서비스만 ──────────────────────────────────────────────────

/** 브랜드에게 받은 자료 칸(받은 사진, 받은 답장, 받은 메일, DM 원문, 메일 원문). */
const SENT_MATERIAL_HEADING = /^(받은 (사진|답장|메일)|DM 원문|메일 원문)/;
const FETCHED_PHOTOS_HEADING = /^가져온 사진/;
const OFFICIAL_ORIGINAL_HEADING = /^공식 페이지 원문/;
const ROAM_SUMMARY_HEADING = /^Roam 부스 요약/;
const FACTS_HEADING = /^확인한 사실/;

/**
 * 가져온 사진, 서비스만인 폴더인가. "## 공식 페이지 원문"이 있고, 브랜드에게 받은 칸이 없고,
 * 사진이 있으면 "## 가져온 사진" 칸이 있어야 한다(사진 출처를 적어 둔 폴더만).
 */
export function isServiceOnlyFolder(sections: MdSection[], photoCount: number): boolean {
  if (!sections.some((s) => OFFICIAL_ORIGINAL_HEADING.test(s.heading))) return false;
  if (sections.some((s) => SENT_MATERIAL_HEADING.test(s.heading))) return false;
  return photoCount === 0 || sections.some((s) => FETCHED_PHOTOS_HEADING.test(s.heading));
}

export interface RoamIntroCandidate {
  /** 앱에 보일 Roam 부스 요약(해요체). */
  display: string;
  /** 공식 페이지 원문(고치지 않음). */
  original: string;
  /** 확인한 사실 칸 — 게이트가 원문에 없는 숫자와 영문을 볼 때 원문과 함께 근거로 본다. */
  evidence?: string;
  status: "use" | "review" | "skip";
  reasons: string[];
}

/** "## Roam 부스 요약"과 "## 공식 페이지 원문". 둘 중 하나라도 비면 review. */
export function extractRoamIntro(sections: MdSection[]): RoamIntroCandidate | null {
  const body = (re: RegExp) => sections.find((s) => re.test(s.heading))?.body.trim() ?? "";
  const display = body(ROAM_SUMMARY_HEADING);
  const original = body(OFFICIAL_ORIGINAL_HEADING);
  if (!display && !original) return null;
  const reasons: string[] = [];
  if (!display) reasons.push("Roam 부스 요약이 없어요");
  if (!original) reasons.push("공식 페이지 원문이 없어요");
  const evidence = body(FACTS_HEADING);
  return {
    display: display || original,
    original: original || display,
    ...(evidence ? { evidence } : {}),
    status: reasons.length ? "review" : "use",
    reasons,
  };
}

/** sources.md 표(| 파일 | … | 원본 주소 |)에서 파일별 원본 주소. 줄의 마지막 http 칸을 쓴다. */
export function photoSourceUrls(sourcesMd: string | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of nfc(sourcesMd ?? "").split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
    const file = cells[0];
    const url = [...cells].reverse().find((c) => /^https?:\/\/\S+$/.test(c));
    if (file && url && !out.has(file)) out.set(file, url);
  }
  return out;
}

// ── manifest ──────────────────────────────────────────────────────────────────

const photoSchema = z
  .object({
    file: z.string().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytes: z.number().int().positive(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    /** 가져온 사진의 원본 주소(sources.md). 서비스만 사진은 이게 있어야 고른다. */
    sourceUrl: z.url().max(1000).optional(),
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
    /**
     * sent(기본, 없으면 sent) = 브랜드가 보낸 사진과 글. service-only = Roam이 공개 페이지에서 가져온 사진과
     * Roam이 정리한 요약 — 서비스(앱과 웹)에만 쓰고 participant_permission은 쓰지 않는다.
     */
    mode: z.enum(["sent", "service-only"]).optional(),
    /** service-only의 소개: Roam 부스 요약(display)과 공식 페이지 원문(original). */
    roamIntro: z
      .object({
        display: z.string().trim().min(1).max(4000),
        original: z.string().trim().min(1).max(4000),
        evidence: z.string().max(8000).optional(),
        status: z.enum(["use", "review", "skip"]),
        reasons: z.array(z.string()),
      })
      .strict()
      .nullable()
      .optional(),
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
  /** 같은 폴더의 sources.md(가져온 사진 원본 주소 표). */
  sourcesMd?: string | null;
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

/** 인스타 주소의 아이디(소문자). */
function igHandle(url: string | undefined): string | undefined {
  return url?.match(/instagram\.com\/([A-Za-z0-9._]+)/i)?.[1].toLowerCase();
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
    // 번호가 없는 행사(홈테이블데코 등)는 소개.md에 적어 둔 brands.v1 키(`키 htd-…`)나 인스타 아이디로 파일 브랜드를 찾는다.
    const mdKey = f.md ? nfc(f.md).match(/키\s+([a-z]+-[0-9a-f]{6,})/)?.[1] : undefined;
    const localBrand =
      no !== undefined
        ? brandByNo.get(no)
        : (input.local.brands.find((lb) => lb.key === mdKey) ??
          (instagram ? input.local.brands.find((lb) => igHandle(lb.instagramUrl) === instagram) : undefined));
    // 번호가 없는 행사의 부스: 소개.md의 부스 번호("키: 부스 DB113") → 없으면 인입 파일 부스를 인스타로. 운영 맞추기는 부스 code → 대표 참가 → 브랜드(plan 1).
    const mdBoothCode = no === undefined ? md.boothCode : undefined;
    const localBooth =
      no !== undefined
        ? boothByNo.get(no)
        : (mdBoothCode ? input.local.booths.find((lb) => lb.code === mdBoothCode) : undefined) ??
          (instagram ? input.local.booths.find((lb) => igHandle(lb.instagramUrl) === instagram) : undefined);
    const boothCode = mdBoothCode ?? localBooth?.code;
    if (no !== undefined && !localBrand) notes.push(`brands.v1 파일에 ny-${no}가 없어요`);
    if (mdBoothCode && !localBooth) notes.push(`소개.md의 부스 번호 ${mdBoothCode}가 인입 파일에 없어요 — 운영 부스 번호로 맞춰 봐요`);
    if (no === undefined && !boothCode) notes.push("주최 측 번호와 부스 번호가 없어요 — brands.v1 키, 인스타, 이름으로만 맞춰요");

    const serviceOnly = isServiceOnlyFolder(md.sections, f.photos.length);
    // 소개 칸 제목이 없으면 받은 답장 칸 안에서 소개 글을 찾는다(애매하면 review). 주최 측 번호가 없는 행사(홈테이블데코 등)의
    // 폴더 모양에만 쓴다 — 번호가 있는 새해 준비상점 폴더는 소개 칸 제목 규칙으로 정리돼 있어 예전 결과를 그대로 둔다.
    const intro = serviceOnly
      ? null
      : (extractBrandIntro(md.sections) ??
        (no === undefined ? extractReplyIntro(md.sections, [folderName, md.title ?? "", instagram ?? "", localBrand?.name ?? ""]) : null));
    const roamIntro = serviceOnly ? extractRoamIntro(md.sections) : null;
    const origin = photoOrigin(md.sections, f.photos.length);
    const ev = permissionEvidence(md.sections);
    const declined = md.sections.some((s) => /거절/.test(s.heading)) && !md.sections.some((s) => /허락/.test(s.heading));
    const sourceUrls = photoSourceUrls(f.sourcesMd);
    if (serviceOnly) {
      notes.push("가져온 사진, 서비스만: 허락 기록(participant_permission)은 쓰지 않아요");
      if (ev.restrictions.length) notes.push(`사진 확인: ${ev.restrictions.join(", ")}`);
      if (declined) notes.push("거절 기록이 있어요");
    }
    let permStatus: "use" | "review" | "none" = "none";
    if (serviceOnly) {
      // 허락은 쓰지 않는다. 사진을 고를지는 아래 사진 단계가 정한다.
    } else if (f.photos.length && !declined) {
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
      if (serviceOnly) {
        const sourceUrl = sourceUrls.get(p.file);
        if (!sourceUrl) notes.push(`${p.file}는 sources.md에 원본 주소가 없어 빼요`);
        const use = !!sourceUrl && !dup && !unusable && !declined && ev.restrictions.length === 0;
        return { ...p, ...(sourceUrl ? { sourceUrl } : {}), use };
      }
      return { ...p, use: permStatus === "use" && !dup && !unusable };
    });
    return {
      key: no !== undefined ? `ny-${no}` : `folder:${nfc(f.folder)}`,
      folder: nfc(f.folder),
      name: localBrand?.name ?? md.title ?? folderName,
      ...(instagram ? { instagram } : {}),
      ...(no !== undefined ? { organizerNo: no } : {}),
      ...(localBrand ? { brandKey: `brands.v1:${input.exhibitionSlug}#${localBrand.key}` } : {}),
      ...(boothCode ? { boothCode } : {}),
      ...(serviceOnly ? { mode: "service-only" as const, roamIntro } : {}),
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
  /** 가져온 사진, 서비스만 폴더 수와 그중 사진을 고른 곳, 고른 장수, 소개(Roam 부스 요약)를 쓸 곳. */
  serviceOnly: number;
  serviceOnlyPhotoBrands: number;
  serviceOnlyPhotos: number;
  serviceOnlyIntroUse: number;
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
    photoBrandsNone: m.brands.filter((b) => b.mode !== "service-only" && b.photos.length > 0 && b.permission.status === "none").length,
    serviceOnly: m.brands.filter((b) => b.mode === "service-only").length,
    serviceOnlyPhotoBrands: m.brands.filter((b) => b.mode === "service-only" && b.photos.some((p) => p.use)).length,
    serviceOnlyPhotos: m.brands.filter((b) => b.mode === "service-only").reduce((n, b) => n + b.photos.filter((p) => p.use).length, 0),
    serviceOnlyIntroUse: m.brands.filter((b) => b.mode === "service-only" && b.roamIntro?.status === "use").length,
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
  /** 이 행사 이름(서비스만 소개의 말투 게이트가 행사 이름이 들어갔는지 본다). */
  fairNames?: string[];
  /**
   * brands.v1 파일(data/brands/<slug>.json)의 브랜드. manifest brandKey(`brands.v1:<slug>#<key>`)로 찾아 그 웹 주소를
   * 운영 브랜드 웹 주소와 맞춘다(2026-12-09). 운영 브랜드에 파일 키가 안 남은 경우(다른 길로 먼저 생긴 브랜드)를 잇는다.
   */
  localBrands?: { key: string; instagramUrl?: string; websiteUrl?: string }[];
}

export type MatchedBy = "booth" | "brandKey" | "instagram" | "domain" | "name";

export interface ReceivedPlan {
  key: string;
  folder: string;
  name: string;
  exhibitorId: string | null;
  participantId: string | null;
  boothId: string | null;
  matchedBy: MatchedBy[];
  /** sent = 브랜드가 보낸 자료(허락까지 씀), service-only = 가져온 사진과 Roam 요약(허락 안 씀). */
  mode: "sent" | "service-only";
  intro: {
    action: "write" | "same" | "conflict" | "review" | "none";
    text?: string;
    current?: { status: string; display?: string };
    expected: Pick<ProfileField, "status" | "updatedAt"> | null;
    /** 쓸 상태와 값. sent는 artist_confirmed { original=display=보낸 글 }, service-only는 reviewed { original, display, gate }. */
    write?: {
      status: "artist_confirmed" | "reviewed";
      value: { original: string; display: string; gate?: { ok: boolean; issues: string[] } };
    };
  };
  photos: {
    action: "fill" | "replace-organizer" | "same" | "conflict" | "review" | "none";
    uploads: { file: string; key: string; url: string; contentType: string; bytes: number; resize: boolean }[];
    value: { path: string; scope: string; source?: string }[];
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
const FETCHED_PHOTO_SCOPE = "Roam이 공개 페이지에서 가져온 사진(서비스만). 인스타 게시 허락이 아니에요";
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
  // brands.v1 파일 브랜드의 웹 도메인 키(lib/exhibitor/identity, 참가사 자동 연결과 같은 규칙). 파일 안에서 여러 브랜드가 같은
  // 도메인을 쓰면 신원이 못 되니 센다.
  const localByKey = new Map((input.localBrands ?? []).map((lb) => [`brands.v1:${slug}#${lb.key}`, lb]));
  const domainKeyOf = (url: string | undefined) => (url ? identityKeys({ websiteUrl: url })[0] : undefined);
  const localDomainCount = new Map<string, number>();
  for (const lb of input.localBrands ?? []) {
    const k = domainKeyOf(lb.websiteUrl);
    if (k) localDomainCount.set(k, (localDomainCount.get(k) ?? 0) + 1);
  }
  const exById = new Map(graph.exhibitors.map((ex) => [ex.id, ex]));

  return manifest.brands.map((b): ReceivedPlan => {
    const mode = b.mode ?? "sent";
    const serviceOnly = mode === "service-only";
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
    if (!booth && b.boothCode) warnings.push(`부스 번호 ${b.boothCode}가 운영 이 행사에 없어요 — 번호를 확인해 주세요`);
    const viaBooth = booth ? participantById.get(primaryByBooth.get(booth.id) ?? "") : undefined;
    vote(viaBooth?.exhibitorId, "booth");
    // 2) brands.v1 파일 키
    if (b.brandKey) for (const id of exByKey.get(brandKeyIdentity(b.brandKey)) ?? []) if (participantOf.has(id)) vote(id, "brandKey");
    // 3) 인스타
    if (b.instagram)
      for (const k of identityKeys({ instagramUrl: `https://www.instagram.com/${b.instagram}/` }))
        for (const id of exByKey.get(k) ?? []) if (participantOf.has(id)) vote(id, "instagram");
    // 4) 웹 도메인 — brands.v1 파일의 웹 주소가 운영 브랜드 웹 주소와 겹치면 같은 브랜드(CLAUDE.md "도메인이 겹치면 자동 연결").
    //    도메인이 여러 브랜드에 겹치거나, 양쪽 인스타가 다 있는데 서로 다르면 잇지 않고 사람이 본다.
    const domainHolds: string[] = [];
    const localBrand = b.brandKey ? localByKey.get(b.brandKey) : undefined;
    const domainKey = domainKeyOf(localBrand?.websiteUrl);
    if (domainKey) {
      const ids = [...(exByKey.get(domainKey) ?? [])];
      if (ids.length > 1 || (localDomainCount.get(domainKey) ?? 0) > 1)
        domainHolds.push(`웹 도메인(${domainKey})이 여러 브랜드에 겹쳐요 — 도메인으로 잇지 않아요. 사람이 확인해 주세요`);
      else if (ids.length === 1 && participantOf.has(ids[0])) {
        const ex = exById.get(ids[0]);
        const theirs = igHandle(ex?.instagramUrl);
        const ours = b.instagram?.toLowerCase() ?? igHandle(localBrand?.instagramUrl);
        if (theirs && ours && theirs !== ours)
          domainHolds.push(`웹 도메인(${domainKey})은 같은데 인스타가 달라요(받은 자료 @${ours}, 운영 @${theirs}) — 사람이 확인해 주세요`);
        else vote(ids[0], "domain");
      }
    }
    // 5) 이름 — 이름만 같으면 사람이 본다(CLAUDE.md 참가사 규칙). 쓰지 않는다.
    if (votes.size === 0 && domainHolds.length) errors.push(...domainHolds);
    else if (domainHolds.length) warnings.push(...domainHolds);
    if (votes.size === 0 && !domainHolds.length) {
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
    } else if (!domainHolds.length) errors.push(exhibitionId ? "운영에서 이 행사 참가 브랜드를 찾지 못했어요" : "운영에 행사가 없어요");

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
      mode,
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
    const decide = (text: string, write: NonNullable<ReceivedPlan["intro"]["write"]>): ReceivedPlan["intro"] => {
      if (!introField || ["collected", "ai_draft", "stale"].includes(introField.status)) return { ...intro, action: "write", text, write };
      if (curDisplay?.trim() === text) return { ...intro, action: "same", text };
      return { ...intro, action: "conflict", text };
    };
    if (serviceOnly) {
      // Roam이 정리한 부스 요약: 어드민 "공식 소개" 저장과 같은 말투 게이트(mode intro). 걸리면 쓰지 않고 review로 멈춘다.
      const r = b.roamIntro;
      if (r && r.status === "review") {
        intro = { ...intro, action: "review", text: r.display };
        for (const why of r.reasons) warnings.push(`소개 확인: ${why}`);
      } else if (r && r.status === "use") {
        const display = r.display.trim();
        const gate = checkToneConversion({
          mode: "intro",
          original: r.original,
          display,
          protectedTerms: [b.name, ...(r.evidence ? [r.evidence] : [])],
          fairNames: input.fairNames,
        });
        if (!gate.ok) {
          intro = { ...intro, action: "review", text: display };
          for (const why of gate.issues) warnings.push(`소개 말투 게이트: ${why}`);
        } else intro = decide(display, { status: "reviewed", value: { original: r.original.trim(), display, gate } });
      }
    } else if (b.intro && b.intro.status === "review") intro = { ...intro, action: "review", text: b.intro.text };
    else if (b.intro && b.intro.status === "use") {
      const text = b.intro.text.trim();
      // 브랜드가 쓴 그대로: 원문과 화면 문장이 같다. 상태 artist_confirmed라 워커와 다시 쓰기가 건드리지 않는다.
      intro = decide(text, { status: "artist_confirmed", value: { original: text, display: text } });
    }

    // ── 허락 ──
    const curPerm = participantId ? input.permissions[participantId] : undefined;
    const chosen = b.photos.filter((p) => p.use);
    let permission: ReceivedPlan["permission"] = { action: "none" };
    // 서비스만 사진은 허락 없이 고른다(Ted 12-08). 허락 기록은 쓰지 않는다 — permission은 none 그대로.
    const wantsPhotos = (serviceOnly || b.permission.status === "use") && chosen.length > 0;
    if (wantsPhotos && !serviceOnly) {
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
    if (b.photos.length && (serviceOnly ? chosen.length === 0 : b.permission.status === "review")) photos = { ...photos, action: "review" };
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
      const sourceOf = new Map(chosen.map((p) => [p.file, p.sourceUrl]));
      const value = uploads.map((u) => {
        const source = serviceOnly ? sourceOf.get(u.file) : undefined;
        return { path: u.url, scope: serviceOnly ? FETCHED_PHOTO_SCOPE : PHOTO_SCOPE, ...(source ? { source } : {}) };
      });
      if (serviceOnly && chosen.some((p) => !p.sourceUrl)) errors.push("서비스만 사진은 원본 주소(sourceUrl)가 있어야 해요");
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

/** 출처 문자열(Roam이 공개 페이지에서 가져온 사진과 Roam 부스 요약, 서비스만). `roam-fetched:<행사>/<폴더>/소개.md`. */
export const ROAM_FETCHED_SOURCE_PREFIX = "roam-fetched:";
export function roamFetchedSource(slug: string, folder: string): string {
  return `${ROAM_FETCHED_SOURCE_PREFIX}${slug}/${nfc(folder)}/소개.md`;
}

/** 드라이런에 찍을 "쓰는 것 / 안 쓰는 것". 적용 단계(scripts/brand-received.ts)가 실제로 하는 일과 맞춘다. 순수. */
export function describePlanWrites(p: ReceivedPlan): { writes: string[]; skips: string[] } {
  const writes: string[] = [];
  const skips: string[] = [];
  if (p.errors.length || !p.exhibitorId) return { writes, skips: ["아무것도 쓰지 않아요(오류나 맞추기 실패)"] };
  const photoWrite = p.photos.action === "fill" || p.photos.action === "replace-organizer";
  if (photoWrite) {
    writes.push(`Storage 사진 ${p.photos.uploads.length}장`);
    writes.push(`photos 칸 reviewed${p.mode === "service-only" ? "(사진마다 원본 주소)" : ""}`);
  } else skips.push(`photos 칸(${p.photos.action})`);
  if (p.intro.action === "write" && p.intro.write) writes.push(`intro 칸 ${p.intro.write.status}`);
  else skips.push(`intro 칸(${p.intro.action})`);
  if (p.mode === "service-only") skips.push("participant_permission(서비스만이라 쓰지도 바꾸지도 않아요)", "VOC 기록");
  else if ((p.permission.action === "write" || p.permission.action === "extend") && p.permission.patch)
    writes.push(`participant_permission ${p.permission.action === "extend" ? "넓힘" : "granted"} + sent-photo`, "VOC 한 줄");
  else skips.push(`participant_permission(${p.permission.action})`);
  return { writes, skips };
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
    mode: count((p) => p.mode),
    intro: count((p) => p.intro.action),
    photos: count((p) => p.photos.action),
    permission: count((p) => p.permission.action),
    photosToUpload: plans.reduce((n, p) => n + (["fill", "replace-organizer"].includes(p.photos.action) ? p.photos.uploads.length : 0), 0),
  };
}
