import "server-only";
import { cache } from "react";
import type { NextResponse } from "next/server";
import { getRepository } from "@/lib/repositories";
import { fail, isAdminAuthed, notFound } from "@/lib/api/http";
import type { Exhibition } from "@/lib/types";
import { openFields } from "@/lib/exhibition/openable";

/**
 * 방문객 경로의 문지기(2026-11-20 Ted 결정, lib/exhibition/openable.ts).
 *
 * 지도에 놓인 부스가 없는 박람회는 상세, 부스, 지도, 피드를 내주지 않는다. 일부만 비운
 * 데이터를 주면 옛 앱 빌드가 빈 지도를 그린다 — 그래서 409 `NOT_OPEN` 하나로 분명히 말한다.
 * 운영자(admin 쿠키)는 그대로 통과한다 — 콘솔은 부스를 놓기 전부터 그 박람회를 다룬다.
 *
 * 그 앞에 문이 하나 더 있다(0101, Ted 12-09): 서비스에 안 올린 행사는 방문객에게 **없는 행사**다(404).
 * "진행 예정"(409)으로 알리면 행사가 있다는 사실이 새므로 404로 답한다(lib/exhibition/publish.ts).
 */

export const NOT_PUBLISHED_MESSAGE = "행사를 찾을 수 없어요";

/** 요청 단위로 한 번만 묻는다. 0101 적용 전이면 늘 참(예전처럼 보임). */
export const isExhibitionPublishedCached = cache(async (exhibitionId: string): Promise<boolean> => {
  const repo = await getRepository();
  return (await repo.publishedExhibitionIds([exhibitionId])).has(exhibitionId);
});

/** 요청 단위로 한 번만 묻는다(페이지의 generateMetadata와 본문이 같이 부른다). 안 올린 행사는 거짓(openExhibitionIds가 뺀다). */
export const isExhibitionOpenCached = cache(async (exhibitionId: string): Promise<boolean> => {
  const repo = await getRepository();
  return (await repo.openExhibitionIds([exhibitionId])).has(exhibitionId);
});

export const NOT_OPEN_MESSAGE = "아직 진행 예정인 박람회예요";

export function notOpen() {
  return fail("NOT_OPEN", NOT_OPEN_MESSAGE);
}

/**
 * slug로 들어온 방문객 요청을 막을지. 막으면 응답을, 통과면 null을 준다.
 * 행사가 없으면 통과시킨다 — "없음"은 각 라우트가 원래대로 404로 답한다.
 * 안 올린 행사는 404, 올렸지만 지도가 없으면 409 NOT_OPEN.
 */
export async function gateFairBySlug(slug: string): Promise<NextResponse | null> {
  if (await isAdminAuthed()) return null;
  const repo = await getRepository();
  const id = await repo.getExhibitionIdBySlug(slug);
  if (!id) return null;
  return gateVisitor(id);
}

export async function gateFairById(exhibitionId: string): Promise<NextResponse | null> {
  if (await isAdminAuthed()) return null;
  return gateVisitor(exhibitionId);
}

async function gateVisitor(exhibitionId: string): Promise<NextResponse | null> {
  if (!(await isExhibitionPublishedCached(exhibitionId))) return notFound(NOT_PUBLISHED_MESSAGE);
  return (await isExhibitionOpenCached(exhibitionId)) ? null : notOpen();
}

/** 목록에 열림 칸을 붙인다. 행사는 모두 내준다 — 열 수 없는 행사도 목록엔 "진행 예정"으로 보인다. */
export async function withOpenFields<T extends Pick<Exhibition, "id">>(
  exhibitions: T[],
): Promise<(T & ReturnType<typeof openFields>)[]> {
  if (exhibitions.length === 0) return [];
  const repo = await getRepository();
  const open = await repo.openExhibitionIds(exhibitions.map((e) => e.id));
  return exhibitions.map((e) => ({ ...e, ...openFields(open.has(e.id)) }));
}
