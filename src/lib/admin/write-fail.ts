import { NextResponse } from "next/server";
import { fail } from "@/lib/api/http";

/** 서비스가 돌려준 실패를 envelope 응답으로. 503은 표가 아직 없을 때(마이그레이션 적용 전)다. */
export function writeFail(status: 403 | 404 | 409 | 503, reason: string): NextResponse {
  if (status === 403) return fail("FORBIDDEN", reason);
  if (status === 404) return fail("NOT_FOUND", reason);
  if (status === 409) return fail("CONFLICT", reason);
  return NextResponse.json({ error: { code: "CONFLICT", message: reason } }, { status: 503 });
}
