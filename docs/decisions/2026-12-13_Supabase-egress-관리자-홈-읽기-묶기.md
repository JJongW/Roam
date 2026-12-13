# Supabase egress: 관리자 홈 칸을 셀 때 같은 읽기를 한 번만

_2026-12-13 · 헤더 요청(Supabase Free egress 15.3GB/5GB, 307%, 유료 플랜 없이 해결)_

## 사실

- 이번 결제 주기(11-14~12-14) Egress 15.3GB, Log Ingestion 2.29GB. MAU 4.
- 점검비버(`kr.roam.beaver`, launchd `StartInterval 600`)는 10분마다 `loadAdminToday` + `issueGroups`를 돈다.
  로그 `~/Library/Logs/roam-beaver.log`에 12-02~12-13 사이 1,573회(하루 약 139회).
- 비버 드라이런 한 회차를 fetch로 재 보니 Supabase 요청 267번, 응답 본문 30.7MB(gzip 약 5.4MB).
  - `exhibitor` 48번 11.1MB, `exhibition_participant` 48번 6.4MB, `booth_participant` 36번 3.2MB:
    브랜드 그래프(`loadExhibitorGraph`)를 맨 위 한 번 + 연락 보드(`loadContactBoard`)가 행사마다 한 번, 모두 12번 읽었다.
  - 같은 행사의 부스 목록(`listBoothsByExhibitionId`, 부스 + `booth_enrichment`)을 연락 보드와 데이터 이슈가 따로 읽었다.
  - 오류 로그(`listIssues`)를 홈 칸과 비버가 따로 읽었다.
- 비교로 방문객 지도 한 번의 읽기는 행사 둘에 요청 38번, 본문 1.7MB(gzip 약 0.26MB)였다.

## 해석

- 비버 한 회차 gzip 5.4MB × 하루 139회 × 30일 ≈ 22GB. 맥이 자거나 꺼진 시간을 빼면 이번 주기 15.3GB의 대부분이 비버다.
- 요청 수도 비버(267 × 약 4,200회 ≈ 110만)가 가장 많아 로그 2.29GB의 큰 몫이다.
- 관리자 홈(`/admin`, `loadAdminHome`)과 `/admin/overview`도 같은 함수라 한 번 열 때마다 같은 양을 읽었다.

## 결정(이 PR)

- `src/lib/repositories/read-memo.ts` `withRunMemo`: 한 회차 동안 고른 읽기(`loadExhibitorGraph`, `listBoothsByExhibitionId`,
  `listBoothsFull`, `listIssues`)를 인자별로 한 번만 부른다. 실패는 기억하지 않는다. 회차를 넘는 캐시가 아니라 최신성은 그대로다.
- `loadAdminToday`, `loadAdminHome`, `worker/beaver.ts`가 이 겉감을 쓴다. 칸 숫자는 바뀌지 않는다(테스트가 감싸기 전과 비교).
- 예상: 비버 한 회차 본문 30.7MB → 약 10MB(브랜드 그래프 반복 약 19.5MB, 부스 목록 반복, 오류 로그 한 번).
  요청 267 → 약 120. 월 egress 약 −65%(비버분).

## 고르지 않은 것

- 회차를 넘는 캐시(Next `unstable_cache`, 저장소 전역 메모): 관리자 쓰기 뒤 숫자가 늦게 바뀌고, 맥 워커와 CLI 쓰기는 무효화할 길이 없다.
- 비버 주기 늘리기(600초 → 3600초): 효과는 가장 크지만 launchd 값이라 Ted 허락이 필요하다. 제안으로만 남긴다.
- 공개 API CDN 캐시: 방문객 읽기는 비버에 비해 작아(지도 한 번 gzip 약 0.13MB) 지금은 하지 않는다.

## 적용 시점

- 비버는 Roam-worker 실행본(`origin/main`)에서 돈다. dev → main 머지 뒤 Roam-worker를 갱신해야(Ted 허락) 효과가 난다.
  관리자 홈은 Vercel 배포(main)로 바로 받는다.
