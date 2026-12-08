import { getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { isMissingTableError } from "@/lib/repositories/errors";
import { writeFail } from "@/lib/admin/write-fail";
import { thresholdsSchema } from "@/lib/admin/metric-thresholds";
import { getMetricAlertStore, MISSING_0094 } from "@/lib/admin/metric-alert-server";

/**
 * 나빠짐 기준 바꾸기(2026-12-08 Ted PRD 인터뷰 14). 지표 > 행사별 맨 아래 "기준 바꾸기"가 부른다.
 * 열쇠는 빈칸 채우기(edit, 인터뷰 13 역할 표). 바꾼 사람과 시각은 metric_alert_setting(0094) 그 줄에 남는다.
 * 0094 적용 전이면 503으로 그 까닭을 돌려준다(화면은 기본값으로 계속 판정한다).
 */
export async function PUT(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("edit");
    if (denied) return denied;
    const parsed = await parseBody(req, thresholdsSchema);
    if (!parsed.ok) return parsed.res;
    try {
      await getMetricAlertStore().saveThresholds(parsed.data, await getAdminActor());
    } catch (e) {
      if (isMissingTableError(e)) return writeFail(503, `${MISSING_0094}. 0094를 적용하면 여기서 바꿀 수 있어요`);
      throw e;
    }
    return ok({ thresholds: parsed.data });
  });
}
