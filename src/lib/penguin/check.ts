// 답장 초안 결정적 검사. 순수, LLM 없음("서비스가 판단, LLM은 말만").
//
// 초안을 막지는 않는다. 걸리면 초안 아래 경고 줄로 보여 주고 사람이 고치거나 `더 짧게`처럼 다시 쓰게 한다.
// 기준(Roam-design docs/brand/00_brand-rules.md):
//  - §5 가운뎃점(·) 금지
//  - §1 Roam이 행사를 "전시"라고 부르지 않기(행사명, 장소명, 브랜드명 같은 고유명사 안의 "전시"는 예외)
//  - §5 2026-11-17 브랜드에 보내는 DM과 메일 답장은 합니다체. 해요체 문장이 섞이면 알린다
//    (Ted 원문 틀에도 "싶어요!" 같은 해요체가 있다. 그래서 막지 않고 경고만 한다)

const MIDDLE_DOT = /[·ㆍ∙•‧]/;

/**
 * 해요체 모양이지만 합니다체 글에도 그대로 쓰는 끝: 인사 "안녕하세요", 부탁 "~주세요", 물음 "~ㄹ까요?".
 * Ted 원문 DM 틀도 "보내 주실 수 있을까요?"를 쓴다.
 */
const POLITE_OK = /(세요|까요)$/;

function sentences(s: string): string[] {
  return s
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=[.!?。…])\s+/))
    .map((x) => x.trim())
    .filter(Boolean);
}

/** 문장 끝(문장부호, 이모지, 닫는 괄호를 뗀 뒤)이 해요체인가. */
function endsHaeyo(sentence: string): boolean {
  const core = sentence.replace(/[\s.!?~。…)\]"'”’\p{Extended_Pictographic}\u{FE0F}]+$/gu, "");
  if (POLITE_OK.test(core)) return false;
  return /요$/.test(core);
}

export function checkDraft(body: string, protectedTerms: string[] = []): string[] {
  const warnings: string[] = [];
  if (MIDDLE_DOT.test(body)) warnings.push("가운뎃점(·)이 들어 있어요");
  let stripped = body;
  for (const t of protectedTerms.filter((x) => x && x.includes("전시")).sort((a, b) => b.length - a.length)) {
    stripped = stripped.split(t).join(" ");
  }
  if (stripped.includes("전시")) warnings.push("\"전시\"라는 말이 들어 있어요(박람회, 페어, 행사로 바꿔요)");
  const haeyo = sentences(body).filter(endsHaeyo);
  if (haeyo.length) {
    const sample = haeyo[0].length > 40 ? `${haeyo[0].slice(0, 40)}…` : haeyo[0];
    warnings.push(`해요체 문장이 ${haeyo.length}개 섞였어요(예: "${sample}")`);
  }
  return warnings;
}
