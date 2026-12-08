// VOC 고르기 한 회차의 단계 묶음(맥 worker/voc.ts). 단계마다 따로 실패해도 다음 단계는 돈다.
import { classifyComments, type StepReport, type VocRunDeps } from "./run";

export interface VocPassReport {
  comments: StepReport | { error: string };
}

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);

export async function runVocPass(deps: VocRunDeps): Promise<VocPassReport> {
  const comments = await classifyComments(deps).catch((e) => ({ error: firstLine(e) }));
  return { comments };
}

const line = (name: string, r: StepReport | { error: string }) =>
  "error" in r ? `${name} 실패(${r.error})` : r.notReady ? `${name} 표 없음` : `${name} ${r.checked}개 읽고 ${r.toVoc}개 VOC로${r.failedBatches ? `, 못 읽은 묶음 ${r.failedBatches}` : ""}`;

export function vocPassSummary(r: VocPassReport): string {
  return [line("댓글", r.comments)].join(", ");
}

/** 한 단계라도 실패했거나, 묻기만 하고 하나도 못 읽었으면(claude 로그인 풀림 등) 회차 실패로 남긴다(자동화 화면 빨간 표시). */
export function vocPassFailed(r: VocPassReport): boolean {
  return Object.values(r).some((s: StepReport | { error: string }) => "error" in s || (s.failedBatches > 0 && s.checked === 0));
}
