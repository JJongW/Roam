# 서울일러스트레이션페어V.22 브랜드 먼저 올리기

_2026-11-20 준비. 행사 2026-12-24(목)~27(일) 10:00~18:00, 코엑스 C홀, 주최 오씨메이커스, slug `seoul-illustration-fair-v22`._
_Ted 결정(11-20): "브랜드 먼저 넣어". 부스와 배치도는 공개되면 그때 넣는다(서울디자인페스티벌, 문구전, 새해준비상점과 같은 방식)._

운영 DB 쓰기(3, 5단계)는 Ted가 한다. 나머지는 읽기만 한다. 명령은 Roam 레포 루트(이 PR과 #208 대체 PR이 main에 배포된 뒤)에서 돌린다. **#208 운영 브랜드 가르기(`docs/runbooks/brand-identity-split.md`)를 먼저 끝낸다.**
`.env`는 스크립트가 알아서 읽고 값은 찍지 않는다.

## 미리 준비된 것

| 파일 | 내용 |
|---|---|
| `data/exhibitions/seoul-illustration-fair-v22.json` | 행사 행 본문(`POST /api/exhibitions`). `mapWidth`, `mapHeight`는 V.21 C홀 도면 값(임시) |
| `data/brands/seoul-illustration-fair-v22.json` | brands.v1 965곳. 12-16에 12-15 부스 명단에 맞춤(아래 "12-15 부스 명단에 맞춤"). 그 전엔 11-20 명단 964곳(12-13 #208 판정) |
| `data/brands/_seoul-illustration-fair-v22-held.tsv` | 파일에서 뺀 곳. 12-16 19곳 모두 "부스 명단에 없음"(판정 보류는 12-13부터 0곳, 11-20엔 링크 모음 주소 때문에 82곳) |
| `data/brands/_seoul-illustration-fair-v22-renames.tsv` | 11-20 → 12-15 이름 바뀐 팀 4곳과 근거. 근거가 있는 곳만 적는다 |
| `data/brands/_seoul-illustration-fair-v22-dropped-intros.tsv` | V.21 소개 중 지난 회차 부스 번호, 날짜, 회차 표기가 있어 비운 122곳(원문과 걸린 표기) |
| `scripts/brands-from-sif.ts` | 명단 TSV + 프로필 대조 → brands.v1 (`npm run brands:sif`), `--booths`로 부스 명단에 맞춤 |

11-20 명단 964줄 + 12-15 새 팀 20 - 부스 명단에 없는 19 = 파일 965 = 부스 965.

- V.21에서 잇는 소개 중 "서일페 D40", "7/30~8/2", "7월", "V.21"처럼 지난 회차 부스 번호, 날짜, 회차 표기가 있는 101곳은 비웠다(11-20 Ted).
  작가 원문이라 고쳐 쓰지 않고(가운뎃점 포함) 통째로 뺀다. 12-13 판에서 122곳, 남은 소개는 238곳. 생성할 때 `--dropped-intros`로 비운 목록을 뽑아 눈으로 훑는다.

- 오크레오 프로필 대조(`profile-check-2026-11-20.tsv`, 11-20): 같은 작가 102, 다른 작가 3. 이 판정을 반영했다.
- **같은 이름 카드 둘**: "결", "이륙"은 오크레오에 같은 이름 작가가 둘이라 명단에 두 번 나온다. 한 줄은 V.21 작가, 한 줄은 다른 작가라
  두 브랜드로 따로 넣었다. 파일 키는 `sif22-<이름>-<오크레오 프로필 id>`. 이름만 같은 단독 이름은 `sif22-<이름>`.
- "이니룸"은 V.21 리틀타이니룸과 다른 작가라 새 브랜드다.
- 11-20 판은 82곳을 보류했다. V.21 링크가 링크 모음 서비스(link.inpock.co.kr, instabio.cc, grafolio, marpple, threads 등)라
  옛 `lib/exhibitor/identity.ts`가 도메인 하나로 맞대 다른 작가와 뭉치는 곳이었다(같은 이름 56, 프로필 대조로 같은 작가 26, mock 재현: "러브미모어" 아래 V.21 부스 27곳).
  12-13 #208 판정(계정 단위)으로 다시 만들어 보류 0, 82곳 모두 파일에 들어갔다(아래 "#208 뒤").

### 확인 대상: 같은 작가인데 인스타가 바뀐 3곳

페어 이력(V.21 같은 부스 코드)으로 같은 작가로 두었다. 인스타는 V.22 프로필 쪽이 최신이라 그걸 적었다(V.21 인스타로 덮지 않음).
V.21 브랜드에는 V.21 웹 주소로 이어진다(mock에서 이음 확인). 기존 브랜드의 링크 칸이 이미 차 있으면 V.22 인스타는 칸에 들어가지 않으니,
적용 뒤 `/admin/brands`에서 그 브랜드 링크를 사람이 고친다.

| V.22 | V.22 프로필 인스타 | V.21 인스타 | V.21 부스 | 잇는 키 |
|---|---|---|---|---|
| 브르 | @13u12u | @baksaesama_ | K53 | linktr.ee/babybrr |
| 서로 | @seoro__d | @seoro_illust | L20 | V.21 웹(구글 드라이브 주소) |
| 히밍 | @heemingraphics | @heemingraphic | P15 | linktr.ee/heemingraphic |

## 12-15 부스 명단에 맞춤 (12-16) — 지금 올리는 순서

근거와 숫자는 `docs/decisions/2026-12-16_서일페-V22-브랜드-12-15-명단에-맞춤.md`. 행사 행은 운영에 이미 있다(`exh_seoul_illustration_fair_v22`, 12-11). 아래 1~6은 이 순서를 대신한다.

다시 만들기(읽기만, 운영 브랜드가 바뀌었을 때):

```bash
npm run intake:dry-run -- data/brands/seoul-illustration-fair-v22.json --json /tmp/sif22-brands-plan.json
npm run brands:sif -- --dir ../Roam-design/docs/content/engine/runs/sif-2026-v22 --slug seoul-illustration-fair-v22 \
  --out data/brands/seoul-illustration-fair-v22.json --held data/brands/_seoul-illustration-fair-v22-held.tsv \
  --dropped-intros data/brands/_seoul-illustration-fair-v22-dropped-intros.tsv \
  --booths ../Roam-design/docs/content/engine/runs/sif-2026-v22/official-participants-booths-2026-12-15.tsv \
  --renames data/brands/_seoul-illustration-fair-v22-renames.tsv --name-matches /tmp/sif22-brands-plan.json
```

올리는 순서(Ted):

1. 이 PR 머지, dev → main 배포 확인.
2. 백업: `npm run intake:backup -- seoul-illustration-fair-v22 --label before-sif22-brands`
3. 브랜드 미리보기: `npm run intake:dry-run -- data/brands/seoul-illustration-fair-v22.json`
   12-16 값: 새 브랜드 568, 기존에 이음 396, 파일 안 묶음 1, 참가 사실 새로 962(이미 2), 오류 0.
   "이음 … → <기존 이름>"에서 이름이 다른 줄 중 깜보냥이 → 스튜디오 퐁듀, 달리 → 쪼꼬지 패밀리, 밀디블랙 → 유럽에서 100일, 수집가 무무 → 옐.이는 **운영 브랜드가 이미 뭉친 곳**이다. 그대로 올리면 V.22 작가 둘이 브랜드 하나에 붙는다. 운영 브랜드를 먼저 가를지, 그대로 올리고 나중에 가를지 정한다.
4. 부스까지 미리보기: `npm run intake:dry-run -- data/intake/seoul-illustration-fair-v22.json --after-brands data/brands/seoul-illustration-fair-v22.json`
   12-16 값: 새로 965, 충돌 0, 오류 0, 부스 965 → 브랜드 962, **부스 단계 새 브랜드 0**. 0이 아니면 멈춘다.
5. `/admin/intake`에 `data/brands/seoul-illustration-fair-v22.json` 올려 미리보기 확인 뒤 적용.
6. 백업: `npm run intake:backup -- seoul-illustration-fair-v22 --label before-sif22-booths`
7. `npm run intake:dry-run -- data/intake/seoul-illustration-fair-v22.json`이 "부스 단계 새 브랜드 0"인지 다시 보고 `/admin/intake`에 `data/intake/seoul-illustration-fair-v22.json` 올려 적용.
8. `npm run intake:dry-run -- data/brands/seoul-illustration-fair-v22.json`을 다시 돌려 새 브랜드 0, 참가 사실 새로 0. `/admin/brands/links`에서 이름만 같은 후보(와콤코리아, 빵부스러기, 치즈민트 등)를 본다.

## 1. 백업 (읽기만)

```bash
npm run intake:backup -- seoul-illustration-fair-v22 --label before-brands
```

`data/intake/_backup/seoul-illustration-fair-v22-before-brands-<시각>.json`(gitignore)에 브랜드 그래프 전체와 프로필 칸 전체가 남는다.

## 2. 미리보기 (읽기만)

```bash
npm run intake:dry-run -- data/exhibitions/seoul-illustration-fair-v22.json
npm run intake:dry-run -- data/brands/seoul-illustration-fair-v22.json --brands-only-if-missing --json /tmp/seoul-illustration-fair-v22-brands-plan.json
```

- 행사 행: "형식 통과, 운영에 아직 없어요".
- 브랜드: 오류 0, 파일 안 묶음 1(융과 요즘강아지 덕구, 같은 작가). mock 기대값은 새 브랜드 569, 기존에 이음 394, 이름만 같음 11.
- **"이음 … → <기존 이름>" 줄에서 기존 이름이 V.22 이름과 다른 곳이 있으면 멈춘다**(운영 V.21 브랜드가 다른 작가와 뭉쳐 있다는 뜻).
- 이름만 같음 중 V.21과 같은 이름으로 본 곳(링크가 없거나 운영 부스에 링크가 없는 곳)은 기존 브랜드가 하나뿐이면 id를 적을 수 있다.

```bash
npm run brands:sif -- --dir ../Roam-design/docs/content/engine/runs/sif-2026-v22 --slug seoul-illustration-fair-v22 --out data/brands/seoul-illustration-fair-v22.json --held data/brands/_seoul-illustration-fair-v22-held.tsv --name-matches /tmp/seoul-illustration-fair-v22-brands-plan.json
npm run intake:dry-run -- data/brands/seoul-illustration-fair-v22.json --brands-only-if-missing
```

## 3. 행사 행 만들기 (운영 쓰기, Ted)

`/admin/intake`에 `data/exhibitions/seoul-illustration-fair-v22.json`을 올려 미리보기를 보고 적용한다. 파일의 slug(`seoul-illustration-fair-v22`)가 그대로 들어간다.
(11-20 판의 브라우저 콘솔 `fetch`는 운영 쓰기에 미리보기가 없어 쓰지 않는다.)

`npm run intake:dry-run -- data/exhibitions/seoul-illustration-fair-v22.json`이 "이미 있어요(운영 행 id)"로 바뀌는지 본다.
새 행사는 서비스에 안 올린 채(0101) 시작한다. 방문객에게 보이게 하려면 `/admin/exhibitions`에서 "서비스에 올리기"를 누른다(Ted 판단).

## 4. 브랜드 미리보기 다시 (읽기만)

```bash
npm run intake:dry-run -- data/brands/seoul-illustration-fair-v22.json --json /tmp/seoul-illustration-fair-v22-brands-plan.json
```

참가 사실 새로 963(이미 0), 오류 0.

## 5. 적용 (운영 쓰기, Ted)

`/admin/intake`에 `data/brands/seoul-illustration-fair-v22.json`을 올려 미리보기를 보고 적용한다.

## 6. 확인

```bash
curl -s "https://roam.ai.kr/api/exhibitions?limit=200" | jq '.data.data[] | select(.slug=="seoul-illustration-fair-v22") | {name, openable, availability}'
npm run intake:dry-run -- data/brands/seoul-illustration-fair-v22.json   # 다시 돌려 새 브랜드 0, 참가 사실 새로 0
```

- 서비스에 올린 뒤에만 목록에 나온다. 올리면 `openable: false`, `availability: "upcoming_no_map"`. 웹 홈과 iOS 목록에 흐린 "진행 예정" 줄로 보인다.
- `/admin/brands/links`에 이름만 같은 참가 후보가 올라온다. 사람이 본다.

## #208 뒤 (보류 82곳 넣기) — 12-13에 파일에 들어감

12-13 #208을 dev로 옮긴 판 위에서 같은 명령으로 다시 만들었다. 보류 0, 파일 964곳. 11-20 미리 계산과 같다:
추가분 82곳은 81묶음이 되어 모두 V.21 브랜드에 이음, 새 브랜드 0, 이름이 다른 브랜드에 이어진 곳 0.
"융"과 "요즘강아지 덕구"는 같은 작가(@22yyung, V.21 J53과 J26 두 부스)라 한 브랜드다.
전체로는 새 브랜드 569, 이음 394, 참가 963(mock).

```bash
npm run brands:sif -- --dir ../Roam-design/docs/content/engine/runs/sif-2026-v22 --slug seoul-illustration-fair-v22 --out data/brands/seoul-illustration-fair-v22.json --held data/brands/_seoul-illustration-fair-v22-held.tsv --dropped-intros data/brands/_seoul-illustration-fair-v22-dropped-intros.tsv
```

운영 브랜드 가르기 전에 이 파일을 올리면 뭉친 V.21 브랜드에 V.22 작가가 붙는다. 2단계 미리보기의 "이음 … → <기존 이름>"에서 이름이 다른 줄이 있으면 멈춘다.

## 되돌리기 (운영 쓰기, Ted, Supabase SQL Editor)

되돌리기 버튼은 없다. 먼저 `select`로 수를 보고, 맞으면 같은 조건으로 지운다. 지우기 전에 1단계 백업이 있어야 한다.

```sql
-- 이 인입이 새로 만든 브랜드(파일 키가 남아 있다)
with new_ex as (
  select id from exhibitor
  where exists (select 1 from jsonb_array_elements_text(coalesce(metadata->'brandKeys', '[]'::jsonb)) k where k like 'brands.v1:seoul-illustration-fair-v22#%')
)
select
  (select count(*) from new_ex) as new_brands,
  (select count(*) from exhibition_participant where exhibition_id = (select id from exhibition where slug = 'seoul-illustration-fair-v22')) as participants,
  (select count(*) from brand_profile_field f where f.exhibitor_id not in (select id from new_ex)
     and (f.sources @> '["https://www.ocreo.kr/fair/sif22"]'::jsonb
          or exists (select 1 from jsonb_array_elements_text(f.sources) s where s like '오크레오 V.21 참가자 프로필%'))) as filled_on_existing;

begin;
-- 기존(V.21) 브랜드에 이 인입이 채운 칸. 빈 칸만 채웠으니 지우면 전과 같다.
delete from brand_profile_field f
where f.exhibitor_id not in (
    select id from exhibitor
    where exists (select 1 from jsonb_array_elements_text(coalesce(metadata->'brandKeys', '[]'::jsonb)) k where k like 'brands.v1:seoul-illustration-fair-v22#%'))
  and (f.sources @> '["https://www.ocreo.kr/fair/sif22"]'::jsonb
       or exists (select 1 from jsonb_array_elements_text(f.sources) s where s like '오크레오 V.21 참가자 프로필%'));
-- 이 행사 참가 사실(연결 후보와 출전 칸은 cascade로 같이 지워진다)
delete from exhibition_participant where exhibition_id = (select id from exhibition where slug = 'seoul-illustration-fair-v22');
-- 새로 만든 브랜드(칸은 cascade)
delete from exhibitor
where exists (select 1 from jsonb_array_elements_text(coalesce(metadata->'brandKeys', '[]'::jsonb)) k where k like 'brands.v1:seoul-illustration-fair-v22#%');
-- 행사 행은 인입 전부터 운영에 있던 행(12-11 공개)이라 지우지 않는다.
commit;
```

- 적용 뒤 V.21 브랜드 칸 일부가 stale로 바뀌고 초안 잡이 생긴다(새 출전 뒤처리, `lib/brands/jobs.ts`). 위 SQL은 그걸 되돌리지 않는다.
  필요하면 백업 파일의 `profileFields`에서 그 칸의 `status`를 되살린다.
- 참가 사실에 허락 기록(`participant_permission`)이 붙은 뒤에는 `on delete restrict`로 지우기가 막힌다. 그때는 허락 기록부터 본다.
