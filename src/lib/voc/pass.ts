// VOC 고르기 한 회차의 단계 묶음(맥 worker/voc.ts). 단계마다 따로 실패해도 다음 단계는 돈다.
import type { Repository } from "@/lib/repositories/types";
import { classifyComments, copyBrandReplies, sortVisitorMail, type InboundSource, type StepReport, type VocRunDeps } from "./run";

export interface VocPassDeps extends Omit<VocRunDeps, "repo"> {
  repo: VocRunDeps["repo"] & Pick<Repository, "listUncheckedVocMail" | "setVocMailVerdict" | "linkVocMailToVoc">;
  /** 브랜드 답장(우편펭귄 받은 글). 없으면 그 단계를 건너뛴다. */
  inbound?: InboundSource;
  brandName?: (participantId: string) => string | null;
  fairSlug?: (exhibitionId: string) => string | null;
}

type Step = StepReport | { error: string };

export interface VocPassReport {
  comments: Step;
  replies: Step;
  mail: Step;
}

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);
const SKIPPED: StepReport = { notReady: true, checked: 0, toVoc: 0, failedBatches: 0 };

export async function runVocPass(deps: VocPassDeps): Promise<VocPassReport> {
  const fail = (e: unknown) => ({ error: firstLine(e) });
  const comments = await classifyComments(deps).catch(fail);
  const replies = deps.inbound
    ? await copyBrandReplies({
        ...deps,
        inbound: deps.inbound,
        brandName: deps.brandName ?? (() => null),
        fairSlug: deps.fairSlug ?? (() => null),
      }).catch(fail)
    : SKIPPED;
  const mail = await sortVisitorMail(deps).catch(fail);
  return { comments, replies, mail };
}

const line = (name: string, r: Step) =>
  "error" in r ? `${name} 실패(${r.error})` : r.notReady ? `${name} 표 없음` : `${name} ${r.checked}개 읽고 ${r.toVoc}개 VOC로${r.failedBatches ? `, 못 읽은 묶음 ${r.failedBatches}` : ""}`;

export function vocPassSummary(r: VocPassReport): string {
  return [line("댓글", r.comments), line("브랜드 답장", r.replies), line("메일", r.mail)].join(", ");
}

/** 한 단계라도 실패했거나, 묻기만 하고 하나도 못 읽었으면(claude 로그인 풀림 등) 회차 실패로 남긴다(자동화 화면 빨간 표시). */
export function vocPassFailed(r: VocPassReport): boolean {
  return Object.values(r).some((s: Step) => "error" in s || (s.failedBatches > 0 && s.checked === 0));
}
