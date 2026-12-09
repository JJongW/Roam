import Link from "next/link";
import { getRepository } from "@/lib/repositories";
import { SURVEY_ID } from "@/lib/survey/questions";
import type { VocInboxItem } from "@/components/admin/voc/voc-inbox";
import { VocBoard } from "@/components/admin/voc/voc-board";
import { VocComments } from "@/components/admin/voc/voc-comments";
import { VocPaste } from "@/components/admin/voc/voc-paste";
import { VOC_INBOX_LIMIT, VOC_READ_LIMIT, groupByTopic, vocTags } from "@/lib/voc/view";
import type { IgComment, VocFeedback } from "@/lib/types";
import type { Repository } from "@/lib/repositories/types";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const dynamic = "force-dynamic";
export const metadata = { title: "VOC" };

/** "VOC로 안 간 댓글"에 보이는 수. */
const COMMENTS_SHOWN = 50;

/**
 * VOC 받은함(PRD 인터뷰 9 시안 A, 2026-12-08). 의견 최근 30건을 새 것부터 보인다.
 * 인스타 댓글(인터뷰 16): 다 저장하고 AI가 질문이나 불편만 옮긴다. 아래 "VOC로 안 간 댓글"에서 사람이 다시 골라 올린다.
 * 브랜드 답장의 서비스 얘기와 방문객 메일은 AI가 옮기고, 잘못 옮긴 건 상세의 "VOC에서 빼기"로 뺀다. 인스타 DM은 붙여 넣는다.
 * 원문은 고치지 않는다. 모으는 곳이 없는 출처는 "수집 필요"로만 두고 숫자를 지어내지 않는다.
 * 30건이 넘으면 주제 묶음(시안 B)이 먼저다(VocBoard). 주제는 맥 VOC 워커가 빈칸일 때 붙인다.
 */
async function loadComments(repo: Repository): Promise<{ comments: IgComment[] | "not-ready"; commentsError: string; nowMs: number }> {
  const nowMs = Date.now();
  try {
    return { comments: await repo.listIgComments({ filter: "not-in-voc", limit: COMMENTS_SHOWN }), commentsError: "", nowMs };
  } catch (e) {
    return { comments: "not-ready", commentsError: e instanceof Error ? e.message : String(e), nowMs };
  }
}

export default async function AdminVocPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const repo = await getRepository();

  let feedback: VocFeedback[] | "not-ready" = [];
  let loadError = "";
  try {
    feedback = await repo.listVocFeedback({ limit: VOC_READ_LIMIT });
  } catch (e) {
    loadError = e instanceof Error ? e.message : String(e);
  }

  const { comments, commentsError, nowMs } = await loadComments(repo);

  // 설문 자유 응답은 이미 모으는 출처다. 수만 세고 원문은 설문 화면에서 본다.
  let surveyComments: number | null = null;
  try {
    surveyComments = (await repo.listSurveyResponses(SURVEY_ID)).filter((r) => r.comment?.trim()).length;
  } catch {
    surveyComments = null;
  }

  const { data: fairs } = await repo.listExhibitions({ limit: 1000, includeUnpublished: true });
  const nameBySlug = new Map(fairs.map((f) => [f.slug, f.name]));
  const items: VocInboxItem[] =
    feedback === "not-ready"
      ? []
      : feedback.map((f) => ({ feedback: f, tags: vocTags(f, (s) => nameBySlug.get(s)) }));
  const appCount = feedback === "not-ready" ? null : feedback.filter((f) => f.source === "app").length;
  const count = (...sources: VocFeedback["source"][]) => (feedback === "not-ready" ? 0 : feedback.filter((f) => sources.includes(f.source)).length);
  const igCount = count("instagram", "instagram_dm");
  const mailCount = count("mail", "brand_reply");
  const commentsReady = comments !== "not-ready" && !commentsError;
  // 최근 VOC_READ_LIMIT건만 읽는다. 다 찼으면 출처별 수는 "이상"이다.
  const more = feedback !== "not-ready" && feedback.length >= VOC_READ_LIMIT ? "+" : "";

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-extrabold">VOC</h1>
        <p className="text-sm text-muted-foreground">
          방문객과 사용자가 남긴 말을 한 곳에서 읽어요. {VOC_INBOX_LIMIT}건까지는 받은함, 넘으면 주제 묶음이 먼저예요. 주제는 AI가 붙이고, 원문은 고치지 않고 그대로 보여요.
        </p>
      </header>

      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <SourceCard
          name="앱 안 의견"
          value={appCount == null || appCount === 0 ? "기록 없음" : `${appCount}${more}건`}
          note="설정, 로미 시트, 회고에서 받아요"
        />
        <SourceCard
          name="인스타 댓글과 DM"
          value={igCount === 0 ? "기록 없음" : `${igCount}${more}건`}
          note={commentsReady ? "댓글은 질문과 불편만 AI가 옮기고, DM은 아래에 붙여 넣어요" : "댓글 표가 아직 없어요. DM은 아래에 붙여 넣어요"}
        />
        <SourceCard
          name="현장 테스트와 설문"
          value={surveyComments == null ? "읽지 못했어요" : surveyComments === 0 ? "기록 없음" : `${surveyComments}건`}
          note="설문 자유 응답"
          href="/admin/survey"
        />
        <SourceCard name="앱스토어 리뷰" value="기록 없음" note="모으는 곳이 없어요" pending />
        <SourceCard
          name="메일과 브랜드 답장"
          value={mailCount === 0 ? "기록 없음" : `${mailCount}${more}건`}
          note="방문객 메일과 브랜드 답장의 서비스 얘기만 AI가 옮겨요"
        />
      </ul>

      {loadError ? (
        <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">
          의견을 읽지 못했어요. ({loadError})
        </p>
      ) : feedback === "not-ready" ? (
        <div className="space-y-1 rounded-xl border border-dashed border-border p-4 text-sm">
          <p className="font-semibold">기록 없음</p>
          <p className="text-muted-foreground">
            의견을 담을 표가 아직 없어요. 마이그레이션 0091(voc_feedback)을 적용하면 앱 안 의견이 여기 쌓여요.
          </p>
        </div>
      ) : (
        <VocBoard items={items} groups={groupByTopic(feedback, (slug) => nameBySlug.get(slug))} />
      )}

      <VocPaste />

      <section className="space-y-2">
        <h2 className="text-lg font-bold">VOC로 안 간 인스타 댓글</h2>
        <p className="text-sm text-muted-foreground">
          AI가 질문이나 불편이 아니라고 본 댓글과 아직 안 읽은 댓글이에요. 놓친 게 있으면 골라 올려 주세요. 받은 지 90일이 지나면 지워져요.
        </p>
        {commentsError ? (
          <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">인스타 댓글을 읽지 못했어요. ({commentsError})</p>
        ) : comments === "not-ready" ? (
          <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
            댓글을 담을 표가 아직 없어요. 마이그레이션 0097(ig_comment)을 적용하면 새 댓글이 쌓여요.
          </p>
        ) : (
          <VocComments comments={comments} nowMs={nowMs} />
        )}
      </section>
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
