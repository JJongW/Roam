// 마이그레이션 적용 전이라 표가 없을 때 저장소가 던지는 에러. 화면은 이걸 "기록 없음 + 적용 안내"로 바꾼다.
// "표 없음"을 "0건"으로 보여 주면 안 된다(CLAUDE.md "없음과 비어 있음"). 그래서 빈 배열이 아니라 따로 던진다.

/** Postgres 42P01(relation does not exist), PostgREST PGRST205(스키마 캐시에 표 없음). */
const MISSING_CODES = new Set(["42P01", "PGRST205"]);

export class MissingTableError extends Error {
  readonly code: string;
  readonly table: string;
  constructor(table: string, code = "PGRST205") {
    super(`표가 없어요(${table}, ${code}). 마이그레이션 적용 전이에요`);
    this.name = "MissingTableError";
    this.table = table;
    this.code = code;
  }
}

/** 표가 없는 에러인가. 저장소가 감싼 MissingTableError, PostgREST 에러 모양({ code }), 메시지만 남은 에러를 모두 본다. */
export function isMissingTableError(e: unknown): boolean {
  if (e instanceof MissingTableError) return true;
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && MISSING_CODES.has(code)) return true;
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return /PGRST205|42P01|relation .* does not exist|schema cache/i.test(msg);
}
