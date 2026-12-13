import "server-only";
// 로컬 화면 확인용 가짜 카드뉴스 편 세 개(2026-12-13 카드뉴스 뷰). 키 없는 mock 모드 개발 서버에서
// CARD_NEWS_FIXTURE=http://localhost:<포트>를 줄 때만 넣는다. 그 주소는 아래 경로의 jpg를 내주는 정적 서버다:
//   fixture-1/20261213T000000Z/01.jpg … 09.jpg, 같은 폴더 thumb/01.jpg …   (2편은 fixture-2/…, 8장)
// 운영(Supabase 키 있음)과 production 빌드에선 devFixtureBase()가 null이라 아무것도 하지 않는다.
import type { Repository } from "@/lib/repositories/types";
import { devFixtureBase } from "./dev-fixture-base";
import { getCardNewsApprovalStore } from "./approval-store";

const g = globalThis as unknown as { __roamCardNewsFixture?: boolean };

const CAPTION_OK = `연말 식탁을 채울 그릇을 찾고 계신다면 이번 홈테이블데코페어에서 만나 보세요.

1장부터 차례로 넘기면 손으로 빚은 도자기, 오래 쓰는 유리컵, 식탁을 밝히는 조명까지 한 번에 볼 수 있어요.
마음에 드는 곳은 저장해 두고 행사장에서 바로 찾아가세요.

#홈테이블데코페어 #도자기 #식탁 #코엑스 #연말선물`;

const CAPTION_BLOCKED = `공방에서 직접 빚은 그릇을 모았어요.

이번 편에는 여섯 곳이 나와요. 장마다 브랜드 이름과 부스 번호를 적어 두었어요.

#홈테이블데코페어 #공방 #도자기`;

export async function seedCardNewsFixture(repo: Repository): Promise<void> {
  const base = devFixtureBase();
  if (!base || g.__roamCardNewsFixture) return;
  g.__roamCardNewsFixture = true;
  const { data: fairs } = await repo.listExhibitions({ limit: 1, includeUnpublished: true });
  const fair = fairs[0];
  if (!fair) return;
  // mock 출전 그래프는 비어 있다. 브랜드 칩이 보이게 가짜 브랜드 여섯 곳을 출전으로 넣는다.
  const names = ["두와", "소록", "혜화요", "흙내가마", "온이포터리", "라인플로우"];
  await repo.applyExhibitorPlan({
    exhibitors: names.map((n, i) => ({ key: `fx${i}`, canonicalName: n })),
    participants: names.map((n, i) => ({ key: `fp${i}`, exhibitorRef: { new: `fx${i}` }, exhibitionId: fair.id, displayName: n })),
    assignments: [],
    candidates: [],
  });
  const people = (await repo.loadExhibitorGraph()).participants.filter((p) => p.exhibitionId === fair.id && names.includes(p.displayName));
  const tomorrow11 = new Date(Date.now() + 864e5).toISOString().slice(0, 10) + "T11:00:00+09:00";

  const ep1 = await repo.upsertCardNewsEpisode(fair.id, 1, { title: "행사 소개", status: "scheduled", slideCount: 9, plannedAt: tomorrow11 });
  const ep2 = await repo.upsertCardNewsEpisode(fair.id, 2, { title: "도자기 그릇과 공방 1", status: "brand_review", slideCount: 8 });
  await repo.upsertCardNewsEpisode(fair.id, 3, { title: "연말을 채울 여섯 곳", status: "making", slideCount: 8 });
  for (const [i, p] of people.entries()) {
    await repo.upsertCardNewsEpisodeBrand(ep1.id, p.id, { confirm: "confirmed", slideNo: i + 2 });
    await repo.upsertCardNewsEpisodeBrand(ep2.id, p.id, { confirm: i === 1 ? "sent" : "confirmed", slideNo: i + 2 });
  }

  const store = getCardNewsApprovalStore();
  const paths = (k: number, n: number) => Array.from({ length: n }, (_, i) => `fixture-${k}/20261213T000000Z/${String(i + 1).padStart(2, "0")}.jpg`);
  const brands = people.map((p) => ({ participantId: p.id, name: p.displayName }));
  await store.savePreview({
    episodeId: ep1.id,
    slideUrls: paths(1, 9),
    caption: CAPTION_OK,
    preparedBy: null,
    preparedAt: "2026-12-13T03:00:00.000Z",
    slideSha256: paths(1, 9).map((_, i) => String(i).padStart(64, "0")),
    source: "publish-preview",
    gateResult: { checkedAt: "2026-12-13T03:00:00.000Z", noBrands: false, brands, problems: [] },
  });
  await store.savePreview({
    episodeId: ep2.id,
    slideUrls: paths(2, 8),
    caption: CAPTION_BLOCKED,
    preparedBy: null,
    preparedAt: "2026-12-13T03:05:00.000Z",
    slideSha256: paths(2, 8).map((_, i) => String(i).padStart(64, "0")),
    source: "publish-preview",
    gateResult: {
      checkedAt: "2026-12-13T03:05:00.000Z",
      noBrands: false,
      brands,
      problems: people.slice(2, 4).map((p) => `${p.displayName}: 허락 범위가 비어 있어요. 무엇을 써도 되는지 연락 보드에 남겨 주세요`),
    },
  });
}
