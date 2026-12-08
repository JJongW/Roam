import { z } from "zod";
import { isApproverAdmin } from "@/lib/admin/approver";
import { adminEmailAllowlist } from "@/lib/env";
import { fail, getAdminActor, notFound, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { planContactAction } from "@/lib/brands/contact-actions";
import { getOutreachStore, subjectsFromGraph } from "@/lib/brands/outreach-store";
import { todayISO } from "@/lib/exhibition/current";

const schema = z.object({ exhibitorId: z.string().min(1).max(200), on: z.boolean() }).strict();

/**
 * 브랜드 파트너 화면의 연락 금지(2026-12-07 PRD 인터뷰 11). 연락 금지는 브랜드 전체(모든 행사)에 걸리고 다시 연락할 곳에서도
 * 빠지므로 승인이 필요한 동작이다. 승인자는 자동화 화면 승인(#280)과 같은 기준 하나다: 관리자 메일이 슬랙 승인자와 이어져 있어야 한다.
 * 저장과 기록은 연락 보드와 같은 길(planContactAction의 set-do-not-contact, outreach-store)로 한다. 기록 한 줄이 남는다.
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("approve");
    if (denied) return denied;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    const { exhibitorId, on } = parsed.data;
    const actor = await getAdminActor();
    if (!actor) return fail("FORBIDDEN", "누가 승인하는지 알 수 없어요. 관리자 계정으로 다시 들어와 주세요");
    if (!isApproverAdmin(actor, adminEmailAllowlist, process.env)) return fail("FORBIDDEN", "연락 금지는 슬랙 승인자와 이어진 관리자만 바꿀 수 있어요(ADMIN_SLACK_USER_IDS)");

    const repo = await getRepository();
    const [graph, store] = await Promise.all([repo.loadExhibitorGraph(), getOutreachStore(repo)]);
    // 옛 부스 키(brand_contact)에는 연락 금지 칸이 없다. 화면만 막지 않고 서버도 거절한다.
    if (store.mode !== "participant") return fail("CONFLICT", "연락 금지는 브랜드 연락처 표(brand_outreach)가 있어야 저장돼요");
    // 연락 금지는 브랜드에 걸리지만 저장 길목은 출전을 받는다. 그 브랜드의 아무 출전 하나로 저장하면 브랜드 전체에 걸린다.
    const subject = subjectsFromGraph(graph).find((s) => s.exhibitorId === exhibitorId);
    if (!subject) return notFound("이 브랜드의 출전을 찾을 수 없어요");
    const prev = (await store.read([subject])).get(subject.participantId)!;
    const plan = planContactAction(prev.view, { type: "set-do-not-contact", on }, { today: todayISO(), logs: prev.logs });
    if (!plan.ok) return fail("CONFLICT", plan.reason);
    const r = await store.apply(subject, plan, actor);
    if (!r.ok) return fail("CONFLICT", r.reason);
    return ok({ doNotContact: r.state.view.doNotContact });
  });
}
