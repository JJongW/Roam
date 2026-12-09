import { listExhibitionsCached } from "@/lib/repositories/cached";
import { getRepository } from "@/lib/repositories";
import { isApproverActor } from "@/lib/admin/access-server";
import { getAdminActor } from "@/lib/api/http";
import { ExhibitionManager } from "@/components/admin/exhibition-manager";
import { adminPageGate } from "@/components/admin/admin-page-gate";

export const metadata = { title: "행사 관리" };
export const dynamic = "force-dynamic";

/**
 * 행사 관리. 행사마다 서비스에 보이는지와 올리기, 내리기 버튼(0101, 2026-12-09 Ted)이 있다.
 * 관리자는 안 올린 행사까지 다 본다. 버튼은 승인자에게만 보이고, 누르면 이 화면 안에서 한 번 더 확인한다.
 * 0101 적용 전이면 노출 상태를 읽을 수 없어 "0101 적용 전"만 보이고 버튼은 없다(모든 행사가 예전처럼 보인다).
 */
export default async function AdminExhibitionsPage() {
  const blocked = await adminPageGate();
  if (blocked) return blocked;
  const repo = await getRepository();
  const [{ data: exhibitions }, states, actor] = await Promise.all([
    listExhibitionsCached("admin"),
    repo.listExhibitionPublishStates().catch((e) => (console.error("[admin/exhibitions] 노출 상태 읽기 실패", e), undefined)),
    getAdminActor(),
  ]);
  const canPublish = await isApproverActor(actor);

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-extrabold">행사 관리</h1>
        <p className="text-sm text-muted-foreground">
          행사를 만들고 정보를 고칠 수 있어요. 새 행사는 서비스에 안 보인 채로 생기고, 올릴지는 승인자가 정해요.
        </p>
      </header>
      <ExhibitionManager
        exhibitions={exhibitions}
        publish={{
          // undefined = 읽기 실패, null = 0101 적용 전
          states: states === undefined ? "error" : states === null ? "pending" : Object.fromEntries(states.map((s) => [s.id, s])),
          canPublish,
        }}
      />
    </div>
  );
}
