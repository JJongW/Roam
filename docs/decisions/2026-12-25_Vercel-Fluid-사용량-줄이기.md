# Vercel Fluid 사용량 줄이기(위험 낮은 것만)

_2026-12-25. Hobby 한도는 호출 100만 번, Active CPU 4시간, Provisioned Memory 360 GB-hrs다. 넘으면 배포가 30일쯤 멈춘다.
메모리는 함수가 DB를 기다리는 동안에도 센다. 그래서 호출 수를 줄이는 것과 한 호출이 기다리는 시간을 줄이는 것 두 갈래로 고쳤다._

## 1. Link 프리페치에는 proxy를 돌리지 않는다

**무엇**: `src/proxy.ts` matcher에 `missing: next-router-prefetch 헤더, purpose: prefetch 헤더`를 더했다. 게이트 규칙(공개 경로, 예외 접두사, 서명 확인)은 그대로다.

**왜**
- 사실: proxy 한 번이 Vercel 호출 한 번이다. 목록 화면은 화면에 들어온 Link마다 프리페치를 보내서 행 수만큼 proxy가 돌았다.
- 실제로 누른 이동에는 프리페치 헤더가 없어서 게이트가 그대로 돈다. Next 문서(`proxy.md` matcher 예시)가 같은 모양을 보여 준다.
- 단점: 로그인하지 않은 브라우저가 로그인이 필요한 화면(`/inbox`, `/me/profile`, `/me/delete`)을 프리페치하면 리다이렉트 대신 화면 껍데기를 받는다. 세 화면 모두 데이터는 API가 신원을 따로 확인하는 클라이언트 화면이라 새는 것이 없다. 그 링크는 로그인한 분에게만 보인다(종, 설정의 프로필과 계정 삭제).
- 버린 안, 공개 경로만 고르는 matcher(허용 목록): 호출은 더 줄지만 경로를 더할 때마다 matcher와 게이트를 같이 고쳐야 한다. 이번 범위 밖이다.

## 2. 긴 목록의 Link는 프리페치하지 않는다

**무엇**: 부스 목록(UI 8)의 분류 줄, 로미가 고른 곳 줄, 분류 안 부스 줄, 홈과 박람회 전체의 박람회 줄(`fair-row`), 다른 박람회 참가 줄(`booth-extras`), 다녀왔어요 목록 줄(`visited-list`), 마이페이지 하트 줄과 박람회 묶음 머리(`me-ui` `HeartRow`, `FairGroupHead`)에 `prefetch={false}`.

**왜**
- 사실: 부스 목록 한 화면이 수십 줄이고 줄마다 프리페치가 서버 렌더 한 번이다. 대부분은 누르지 않는다.
- 하나만 있는 이동 링크(지도 보기 버튼, 설정 줄, 뒤로)는 그대로 둔다. 누를 가능성이 높고 수가 적다.
- 단점: 줄을 누르면 그때 받기 시작해 첫 화면이 조금 늦을 수 있다.
- 화면에서 닿지 않는 옛 컴포넌트(`booth/booth-card`, `exhibition-card`, `feed/interest-feed`, `feed/booth-search`)는 건드리지 않았다.

## 3. 앱 이벤트는 10초씩 모은다

**무엇**: `lib/analytics/app-track.ts` 묶음 간격 1.5초 → 10초. 탭을 떠날 때(pagehide, 숨김)는 기다리지 않고 `navigator.sendBeacon`으로 보내고, 비컨이 없거나 거절하면 keepalive fetch로 보낸다. 본문 모양은 그대로다.

**왜**
- 사실: 묶음 한 번이 호출 한 번이다. 지도에서 몇 번 누르는 사이에 1.5초 묶음이 여러 번 나갔다.
- 비컨 본문은 글자(text/plain)로 보낸다. JSON 타입 Blob은 브라우저에 따라 막히고, 수신구 `parseBody`는 타입과 상관없이 `req.json()`으로 읽는다.
- 단점: 탭이 죽으면(브라우저 강제 종료) 마지막 10초가 빠질 수 있다. 숨김과 pagehide에서 보내니 보통의 닫기와 앱 전환은 잃지 않는다.
- 하지 않은 것: `ui-controls.ts`의 `ui_click`과 `analytics-tracker.tsx`의 부스 `view`는 같은 주소로 가지만 옛 단건 모양이라 서버가 다른 표(`recordAnalytics`, 세션)에 적는다. 묶음으로 바꾸면 적히는 곳과 관리자 차트가 달라져서 그대로 두었다. `ui_click`이 살아 있는 자리는 넓은 화면 지도 확대 축소 버튼뿐이다.

## 4. 관리자 설문 화면 자동 새로 고침 30초 → 2분

**무엇**: `AutoRefresh` 기본 120초, 설문 화면이 기본을 쓴다. 탭으로 돌아오면 바로 한 번 새로 세는 것은 그대로다.

**왜**: 새로 그리기 한 번이 서버 렌더 한 번이다. 열어 둔 탭이 30초마다 하루 종일 돌면 그것만으로 하루 2,880번이다.

## 5. 공개 읽기에 CDN 캐시, 기다리는 읽기는 같이

**무엇**
- `GET /api/booths/[id]`, `GET /api/exhibitions/[slug]/booths`, `GET /api/exhibitions/[slug]`, `GET /api/exhibitions/[slug]/visitor-info`의 200에 `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`(`lib/api/http.ts` `PUBLIC_READ_CACHE`, `publicReadInit`).
- 관리자 쿠키가 있으면 `private, no-store`. 404와 409에는 붙이지 않는다.
- 부스 응답의 세 칸(브랜드 id, 브랜드 사진, 짧은 설명)을 차례로 기다리던 것을 같이 부른다(`lib/booth/app-fields.ts`). 부스 상세는 문(open-gate)과 브랜드 소개도 같이, 부스 목록은 문과 목록 읽기를 같이 부른다.

**왜**
- 사실: 네 라우트는 쿠키나 Bearer로 달라지는 칸이 없다. 달라지는 것은 관리자 쿠키뿐이고, 관리자는 안 올린 행사와 지도 없는 행사를 본다. 그 답이 CDN에 남으면 방문객에게 새므로 관리자 답은 private이다.
- Vercel CDN은 `Vary: Cookie`로 나눠 들지 않는다. 그래서 관리자 답을 따로 드는 대신 아예 들지 않는다. 방문객 200을 관리자가 CDN에서 받아도 올리고 열린 행사라 관리자 답과 같다.
- 404와 409를 들지 않으니 행사를 올리면 바로 보인다. 내리거나 고친 내용은 최대 1분쯤 늦게 반영된다(방문객 지도 부스 캐시 `map-booths.ts`와 같은 크기). 웹 관리자 화면은 이 네 GET을 부르지 않는다.
- 같이 부르는 세 칸은 모두 부스 id만 보고 서로의 결과를 읽지 않는다. 결과가 차례로 부를 때와 같은지 `app-fields.test.ts`가 본다. 문에 막히면 읽은 것은 버린다(내주지 않으니 새지 않는다).
- 하지 않은 것: 행사 목록 `GET /api/exhibitions`는 관리자 답(안 올린 행사 포함)과 방문객 답이 200끼리 달라서, 관리자가 CDN의 방문객 목록을 받을 수 있어 뺐다. 피드는 사람마다 다르고, 커뮤니티, 리뷰, 부스 글은 쓴 사람이 바로 다시 읽어야 해서 뺐다.
- 단점: iOS가 Bearer를 붙여 부르면 CDN이 들지 않을 수 있다. 그래도 같이 부르기로 줄어든 기다림은 남는다.
