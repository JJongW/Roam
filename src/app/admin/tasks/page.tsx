import { getRepository } from "@/lib/repositories";
import { todayISO } from "@/lib/exhibition/current";
import { TaskBoard } from "@/components/admin/tasks/task-board";
import type { OpsTask } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * 할 일(달력토끼, 0079). 열린 할 일은 마감순, 끝낸 할 일은 최근 30개.
 * 박람회가 등록되면 달력토끼가 추천 할 일을 만들어 슬랙 #일정에 올린다. 여기서 고친 값은 다음 알림부터 실린다.
 */
export default async function AdminTasksPage() {
  const repo = await getRepository();
  let open: OpsTask[] = [];
  let done: OpsTask[] = [];
  let loadError = "";
  try {
    open = await repo.listOpsTasks({ status: ["open"] });
    done = (await repo.listOpsTasks({ status: ["done"] }))
      .sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""))
      .slice(0, 30);
  } catch (e) {
    // 0079 적용 전이면 여기로 온다. 빈 목록으로 위장하지 않는다.
    loadError = e instanceof Error ? e.message : String(e);
  }
  const { data: fairs } = await repo.listExhibitions({ limit: 1000 });
  const today = todayISO();

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-extrabold">할 일</h1>
        <p className="text-sm text-muted-foreground">
          박람회가 등록되면 달력토끼가 날짜로 할 일을 추천해 슬랙 #일정에 올려요. 매일 8시, 12시, 18시에 마감이 다가온 할
          일을 알려요. 여기서 고치면 다음 알림부터 반영돼요.
        </p>
      </header>
      {loadError ? (
        <p className="rounded-xl border border-destructive/40 p-3 text-sm text-destructive">
          할 일을 읽지 못했어요. 마이그레이션 0079를 적용했는지 확인해 주세요. ({loadError})
        </p>
      ) : (
        <TaskBoard
          open={open}
          done={done}
          today={today}
          fairs={fairs
            .filter((f) => (f.endDate || f.startDate).slice(0, 10) >= today)
            .sort((a, b) => a.startDate.localeCompare(b.startDate))
            .map((f) => ({ id: f.id, name: f.name }))}
          fairNames={Object.fromEntries(fairs.map((f) => [f.id, f.name]))}
        />
      )}
    </div>
  );
}
