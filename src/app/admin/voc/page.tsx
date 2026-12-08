import Link from "next/link";
import { getRepository } from "@/lib/repositories";
import { SURVEY_ID } from "@/lib/survey/questions";
import { VocInbox, type VocInboxItem } from "@/components/admin/voc/voc-inbox";
import { VOC_INBOX_LIMIT, vocTags } from "@/lib/voc/view";
import type { VocFeedback } from "@/lib/types";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const dynamic = "force-dynamic";
export const metadata = { title: "VOC" };

/**
 * VOC 받은함(PRD 인터뷰 9 시안 A, 2026-12-08). 앱 안 의견 최근 30건을 새 것부터 보인다.
 * 원문은 고치지 않는다. 모으는 곳이 없는 출처는 "수집 필요"로만 두고 숫자를 지어내지 않는다.
 * 30건이 넘으면 주제 묶음(시안 B)이 먼저인데, 주제 붙이기가 아직 없어 지금은 받은함만 있다.
 */
export default async function AdminVocPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const repo = await getRepository();

  let feedback: VocFeedback[] | "not-ready" = [];
  let loadError = "";
  try {
    feedback = await repo.listVocFeedback({ limit: VOC_INBOX_LIMIT });
  } catch (e) {
    loadError = e instanceof Error ? e.message : String(e);
  }

  // 설문 자유 응답은 이미 모으는 출처다. 수만 세고 원문은 설문 화면에서 본다.
  let surveyComments: number | null = null;
  try {
    surveyComments = (await repo.listSurveyResponses(SURVEY_ID)).filter((r) => r.comment?.trim()).length;
  } catch {
    surveyComments = null;
  }

  const { data: fairs } = await repo.listExhibitions({ limit: 1000 });
  const nameBySlug = new Map(fairs.map((f) => [f.slug, f.name]));
  const items: VocInboxItem[] =
    feedback === "not-ready"
      ? []
      : feedback.map((f) => ({ feedback: f, tags: vocTags(f, (s) => nameBySlug.get(s)) }));
  const appCount = feedback === "not-ready" ? null : feedback.length;

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-extrabold">VOC</h1>
        <p className="text-sm text-muted-foreground">
          방문객과 사용자가 남긴 말을 한 곳에서 읽어요. {VOC_INBOX_LIMIT}건까지는 받은함이에요. 원문은 고치지 않고 그대로 보여요.
        </p>
      </header>

      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <SourceCard
          name="앱 안 의견"
          value={appCount == null || appCount === 0 ? "기록 없음" : `${appCount}${appCount >= VOC_INBOX_LIMIT ? "+" : ""}건`}
          note="설정, 로미 시트, 회고에서 받아요"
        />
        <SourceCard name="인스타 댓글과 DM" value="기록 없음" note="댓글 글을 저장하지 않아요" pending />
        <SourceCard
          name="현장 테스트와 설문"
          value={surveyComments == null ? "읽지 못했어요" : surveyComments === 0 ? "기록 없음" : `${surveyComments}건`}
          note="설문 자유 응답"
          href="/admin/survey"
        />
        <SourceCard name="앱스토어 리뷰" value="기록 없음" note="모으는 곳이 없어요" pending />
        <SourceCard name="메일과 브랜드 답장" value="기록 없음" note="서비스 얘기만 옮겨요" pending />
      </ul>

      {loadError ? (
        <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">
          앱 안 의견을 읽지 못했어요. ({loadError})
        </p>
      ) : feedback === "not-ready" ? (
        <div className="space-y-1 rounded-xl border border-dashed border-border p-4 text-sm">
          <p className="font-semibold">기록 없음</p>
          <p className="text-muted-foreground">
            의견을 담을 표가 아직 없어요. 마이그레이션 0091(voc_feedback)을 적용하면 앱 안 의견이 여기 쌓여요.
          </p>
        </div>
      ) : (
        <VocInbox items={items} />
      )}
    </div>
  );
}

function SourceCard({
  name,
  value,
  note,
  pending,
  href,
}: {
  name: string;
  value: string;
  note: string;
  pending?: boolean;
  href?: string;
}) {
  return (
    <li
      className={
        pending
          ? "space-y-1 rounded-xl border border-dashed border-border p-3"
          : "space-y-1 rounded-xl border border-border bg-card p-3"
      }
    >
      <p className="text-xs text-muted-foreground">{name}</p>
      <p className="font-semibold">{value}</p>
      <p className="text-xs text-muted-foreground">
        {href ? (
          <Link href={href} className="text-primary hover:underline">
            {note}
          </Link>
        ) : (
          note
        )}
      </p>
      {pending && <p className="text-xs font-medium text-muted-foreground">수집 필요</p>}
    </li>
  );
}
