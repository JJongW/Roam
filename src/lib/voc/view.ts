import type { VocEntry, VocFeedback, VocSource, VocStatus } from "@/lib/types";

/** 받은함 첫 화면 건수(PRD 인터뷰 9: 30건까지는 받은함 A, 넘으면 주제 묶음 B). */
export const VOC_INBOX_LIMIT = 30;
/** 주제 묶음을 세려고 읽는 최근 의견 수. */
export const VOC_READ_LIMIT = 500;

export const VOC_STATUS_LABEL: Record<VocStatus, string> = {
  new: "새 의견",
  read: "읽음",
  done: "처리함",
};

export const VOC_ENTRY_LABEL: Record<VocEntry, string> = {
  settings: "설정",
  romi: "로미 시트",
  recap: "회고",
};

/** 받은함 한 줄의 출처 이름. */
export const VOC_SOURCE_LABEL: Record<VocSource, string> = {
  app: "앱 안 의견",
  instagram: "인스타 댓글",
  instagram_dm: "인스타 DM",
  survey: "설문",
  appstore: "앱스토어 리뷰",
  mail: "방문객 메일",
  brand_reply: "브랜드 답장",
};

/**
 * 보낸 분 표기를 목록에서 가린다(PRD 인터뷰 9 "개인 정보는 목록에서 가린다"). 앞 두 글자만 남긴다.
 * "@visitor_kim" → "@vi***", "hello@brand.kr" → "he***@brand.kr".
 */
export function maskAuthor(author: string | null): string | null {
  const a = author?.trim();
  if (!a) return null;
  const head = (s: string) => `${[...s].slice(0, 2).join("")}***`;
  const at = a.indexOf("@");
  if (at === 0) return `@${head(a.slice(1))}`;
  if (at > 0) return `${head(a.slice(0, at))}${a.slice(at)}`;
  return head(a);
}

/**
 * 목록 미리보기 글에서 개인 정보로 보이는 것(메일 주소, 전화번호, @계정)을 가린다. 원문은 고치지 않고 상세에서 그대로 보인다.
 */
export function maskPersonal(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "(메일 주소)")
    .replace(/(?:\+?82[-\s]?)?0?1[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/g, "(전화번호)")
    .replace(/@[A-Za-z0-9._]{2,30}/g, (m) => maskAuthor(m) ?? m);
}

/**
 * 한 줄의 꼬리표: 입구, 플랫폼과 버전, 행사와 화면, 로그인 여부. 값이 없으면 지어내지 않는다.
 * 개인 정보는 목록에 내지 않는다(계정 id와 기기 id는 "로그인함", "로그인 안 함"으로만).
 */
export interface VocTag {
  name: string;
  value: string;
}

export function vocTags(f: VocFeedback, fairName: (slug: string) => string | undefined): VocTag[] {
  const platform = f.platform === "ios" ? "iOS" : f.platform === "web" ? "웹" : null;
  const fair = f.exhibitionSlug ? (fairName(f.exhibitionSlug) ?? f.exhibitionSlug) : "행사 없음";
  const tags: (VocTag | null)[] = [
    f.entry ? { name: "입구", value: VOC_ENTRY_LABEL[f.entry] } : null,
    platform ? { name: "플랫폼과 버전", value: [platform, f.appVersion].filter(Boolean).join(" ") } : null,
    { name: "행사와 화면", value: [fair, f.screen].filter(Boolean).join(", ") },
    f.source === "app"
      ? { name: "보낸 분", value: f.userId ? "로그인함" : "로그인 안 함" }
      : f.source === "brand_reply"
        ? // 브랜드 이름은 개인 정보가 아니라 가리지 않는다. 현황판 이름이 없어 보낸 주소가 들어온 경우만 가린다.
          { name: "브랜드", value: (f.author?.includes("@") ? maskAuthor(f.author) : f.author) ?? "모름" }
        : { name: "보낸 분", value: maskAuthor(f.author) ?? "모름" },
    f.tags[0] ? { name: "주제", value: f.tags[0] } : null,
    f.addedBy ? { name: "옮긴 쪽", value: f.addedBy === "ai" ? "AI가 골라 옮김" : "사람이 골라 옮김" } : null,
  ];
  return tags.filter((t): t is VocTag => !!t);
}

/** 받은 시각(한국 시간) "12-08 14:20". */
export function vocTime(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 주제가 한 건뿐이면 묶음으로 보기엔 이르다(시안 B "한 건씩이라 주제로 묶기엔 이르고, 기타로 둬요"). */
export const TOPIC_OTHER = "기타";
export const TOPIC_NONE = "주제 아직 없음";

export interface TopicGroup {
  topic: string;
  ids: string[];
  /** 출처별 건수, 많은 것부터. */
  sources: { name: string; count: number }[];
  /** 행사별 건수, 많은 것부터. 행사를 모르면 "행사 없음". */
  fairs: { name: string; count: number }[];
}

const tally = (names: string[]) =>
  [...names.reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>()).entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

/**
 * 주제 묶음(시안 B). 주제는 tags 첫 칸(AI가 빈칸일 때 붙임). 한 건뿐인 주제는 "기타", 주제가 아직 없으면 "주제 아직 없음".
 * 건수 많은 묶음부터, 기타와 주제 없음은 맨 뒤.
 */
export function groupByTopic(items: VocFeedback[], fairName: (slug: string) => string | undefined): TopicGroup[] {
  const by = new Map<string, VocFeedback[]>();
  for (const f of items) {
    const t = f.tags[0]?.trim() || TOPIC_NONE;
    by.set(t, [...(by.get(t) ?? []), f]);
  }
  const merged = new Map<string, VocFeedback[]>();
  for (const [t, fs] of by) {
    const key = t !== TOPIC_NONE && fs.length < 2 ? TOPIC_OTHER : t;
    merged.set(key, [...(merged.get(key) ?? []), ...fs]);
  }
  const tail = (t: string) => (t === TOPIC_NONE ? 2 : t === TOPIC_OTHER ? 1 : 0);
  return [...merged.entries()]
    .map(([topic, fs]) => ({
      topic,
      ids: fs.map((f) => f.id),
      sources: tally(fs.map((f) => VOC_SOURCE_LABEL[f.source])),
      fairs: tally(fs.map((f) => (f.exhibitionSlug ? (fairName(f.exhibitionSlug) ?? f.exhibitionSlug) : "행사 없음"))),
    }))
    .sort((a, b) => tail(a.topic) - tail(b.topic) || b.ids.length - a.ids.length || a.topic.localeCompare(b.topic));
}
