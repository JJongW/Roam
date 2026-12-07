import type { VocEntry, VocFeedback, VocStatus } from "@/lib/types";

/** 받은함 첫 화면 건수(PRD 인터뷰 9: 30건까지는 받은함 A, 넘으면 주제 묶음 B). */
export const VOC_INBOX_LIMIT = 30;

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
    { name: "보낸 분", value: f.userId ? "로그인함" : "로그인 안 함" },
  ];
  return tags.filter((t): t is VocTag => !!t);
}

/** 받은 시각(한국 시간) "12-08 14:20". */
export function vocTime(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
