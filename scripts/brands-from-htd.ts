/**
 * 홈테이블데코페어 공식 참가업체 디렉터리 → brands.v1 파일과 원본 기록.
 *
 *   npm run brands:htd -- --slug <행사 slug|none> --out <파일.json> [--raw <원본.json>] [--prev <지난 brands.json>] [--no-details]
 *
 * 디렉터리 페이지(ko-kr)를 읽어 위젯 설정값(eventId, eventEditionId, 공개 Algolia appId와 검색 키, 공개 client id)을 꺼낸다.
 * 값은 페이지에 공개로 실린 것이라 매번 다시 읽는다(레포에 적어 두지 않는다).
 * - 명단: Algolia `<eventId>-index`, 위젯과 같은 거르기(recordType:exhibitor AND locale:ko-kr AND eventEditionId:…).
 * - 소셜 링크와 영문 이름: 상세 위젯이 부르는 공개 GraphQL(api.reedexpo.com/graphql/, X-ClientId, 로그인 없음). 0.3초 간격.
 * 로그인 토큰이 필요한 응답(401, 403)이 오면 멈춘다. 우회하지 않는다.
 * --prev: 지난번 파일. 같은 참가업체(key)가 이름을 바꿨으면 지난 이름을 aliases에 남긴다(새 브랜드로 만들지 않는다).
 *   지난 파일에 있었는데 이번 명단에 없는 줄은 지우지 않고 파일 뒤에 그대로 두고 화면에 적는다.
 *
 * **파일만 만든다.** 운영 DB에 쓰지 않는다. 인스타는 디렉터리에 적힌 것만 쓴다(검색으로 찾지 않는다).
 * 변환은 src/lib/intake/htd-official.ts(순수, 테스트 있음).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  buildHtdBrandsFile,
  carryHtdPreviousNames,
  pickHtdInstagram,
  pickHtdWebsite,
  type HtdAlgoliaExhibitor,
  type HtdDetail,
} from "@/lib/intake/htd-official";
import type { BrandsFile } from "@/lib/intake/brands-schema";

const DIRECTORY = "https://www.hometabledeco.com/ko-kr/program/exhibitor_directory.html";
const DETAIL_FORMAT = "https://www.hometabledeco.com/ko-kr/program/exhibitor_directory/directory_detail.{0}.html";
const UA = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130 Safari/537.36";
const GAP_MS = 300;

const argv = process.argv.slice(2).filter((a) => a !== "--");
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const slugArg = opt("--slug");
const out = opt("--out");
const rawOut = opt("--raw");
const prevPath = opt("--prev");
// 같은 경로에 덮어쓸 수 있게 받기 전에 먼저 읽어 둔다.
const prev = prevPath && existsSync(prevPath) ? (JSON.parse(readFileSync(prevPath, "utf8")) as BrandsFile) : null;
const withDetails = !argv.includes("--no-details");
if (!slugArg || !out) {
  console.error("사용법: npm run brands:htd -- --slug <행사 slug|none> --out <파일.json> [--raw <원본.json>] [--no-details]");
  process.exit(1);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const html = await (await fetch(DIRECTORY, { headers: { "User-Agent": UA } })).text();
const page = html
  .replace(/\\x22/g, '"')
  .replace(/\\u002D/g, "-")
  .replace(/\\\//g, "/");
const grab = (re: RegExp, what: string) => {
  const m = re.exec(page);
  if (!m) throw new Error(`디렉터리 페이지에서 ${what}을(를) 찾지 못했어요`);
  return m[1];
};
const eventId = grab(/"eventId":"(evt-[0-9a-f-]+)"/, "eventId");
const eventEditionId = grab(/"eventEditionId":"(eve-[0-9a-f-]+)"/, "eventEditionId");
const appId = grab(/"algoliaConfig":\{"apiKey":"[0-9a-f]+","appId":"([A-Z0-9]+)"/, "Algolia appId");
const apiKey = grab(/"algoliaConfig":\{"apiKey":"([0-9a-f]+)"/, "Algolia 검색 키");
const clientId = grab(/data-apigee-clientid="([A-Za-z0-9]+)"/, "client id");
console.log(`행사 ${eventId}, 회차 ${eventEditionId}`);

const rows: HtdAlgoliaExhibitor[] = [];
for (let page = 0; ; page++) {
  const filters = `recordType:exhibitor AND locale:ko-kr AND eventEditionId:${eventEditionId}`;
  const res = await fetch(`https://${appId}-dsn.algolia.net/1/indexes/${eventId}-index/query`, {
    method: "POST",
    headers: { "X-Algolia-Application-Id": appId, "X-Algolia-API-Key": apiKey, Referer: "https://www.hometabledeco.com/" },
    body: JSON.stringify({ params: new URLSearchParams({ query: "", hitsPerPage: "100", page: String(page), filters }).toString() }),
  });
  if (!res.ok) throw new Error(`명단 응답 ${res.status}`);
  const body = (await res.json()) as { hits: HtdAlgoliaExhibitor[]; nbPages: number };
  rows.push(...body.hits);
  if (page + 1 >= body.nbPages) break;
}
console.log(`명단 ${rows.length}곳`);

const QUERY = `{ exhibitingOrganisation(eventEditionId:"${eventEditionId}", organisationId:"%ORG%"){ id website socialMedia {url name} multilingual { locale displayName } } }`;
const details = new Map<string, HtdDetail>();
if (withDetails)
  for (const r of rows) {
    const res = await fetch("https://api.reedexpo.com/graphql/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-ClientId": clientId,
        Origin: "https://www.hometabledeco.com",
        Referer: "https://www.hometabledeco.com/",
        "User-Agent": UA,
      },
      body: JSON.stringify({ query: QUERY.replace("%ORG%", r.organisationGuid) }),
    });
    if (res.status === 401 || res.status === 403) {
      console.error(`✗ 상세가 로그인을 요구해요(${res.status}). 멈춰요`);
      process.exit(1);
    }
    const body = (await res.json()) as { data?: { exhibitingOrganisation?: HtdDetail | null } };
    const d = body.data?.exhibitingOrganisation;
    if (d) details.set(r.id, d);
    await sleep(GAP_MS);
  }
console.log(`상세 ${details.size}곳`);

const collectedAt = new Date().toISOString().slice(0, 10);
const built = buildHtdBrandsFile({
  rows,
  details,
  exhibitionSlug: slugArg === "none" ? null : slugArg,
  sourceUrl: DIRECTORY,
  detailUrlFormat: DETAIL_FORMAT,
  collectedAt,
  note:
    "홈테이블데코페어 2026 공식 참가업체 디렉터리(RX 위젯의 공개 Algolia 명단과 공개 상세). 소개는 업체가 디렉터리에 쓴 원문 그대로예요. " +
    "인스타와 웹사이트는 디렉터리에 적힌 것만 넣었어요. 부스 번호는 배치도 전 값이라 원본 기록(data/intake/_review/hometabledeco-2026.json)에만 남겼어요",
});
const { excluded } = built;
const carried = prev ? carryHtdPreviousNames(built.file, prev) : { file: built.file, renamed: [], kept: [] };
const file = carried.file;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);

if (rawOut) {
  const raw = {
    source: DIRECTORY,
    collectedAt,
    eventId,
    eventEditionId,
    note: "brands.v1을 만든 원자료. 부스 번호(standReference)는 디렉터리 값 그대로예요(배치도 전, 형식이 섞여 있어요)",
    excluded,
    exhibitors: [...rows]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((r) => {
        const d = details.get(r.id);
        return {
          key: `htd-${r.id.replace(/^exh-/, "").slice(0, 8)}`,
          id: r.id,
          organisationId: r.organisationGuid,
          name: r.exhibitorName,
          company: r.companyName,
          nameOther: (d?.multilingual ?? []).filter((m) => m.locale.toLowerCase() !== "ko-kr").map((m) => m.displayName),
          standReference: r.standReference ?? null,
          mainStandHolder: r.mainStandHolderName ?? null,
          categories: r.exhibitorFilters?.카테고리?.lvl1 ?? r.exhibitorFilters?.카테고리?.lvl0 ?? [],
          representedBrands: r.representedBrands ?? [],
          websiteRaw: d?.website ?? r.website ?? null,
          socialMedia: d?.socialMedia ?? [],
          instagramUrl: pickHtdInstagram(r, d),
          websiteUrl: pickHtdWebsite(d?.website ?? r.website),
          description: r.exhibitorDescription ?? null,
        };
      }),
  };
  mkdirSync(dirname(rawOut), { recursive: true });
  writeFileSync(rawOut, `${JSON.stringify(raw, null, 1)}\n`);
}

const ig = file.brands.filter((b) => b.instagramUrl).length;
const intro = file.brands.filter((b) => b.intro).length;
console.log(`✓ ${out}: 브랜드 ${file.brands.length}곳, 인스타 ${ig}, 소개 ${intro}, 뺀 줄 ${excluded.length}`);
for (const e of excluded) console.log(`  뺌: ${e.name} (${e.why})`);
if (prev) {
  const prevKeys = new Set(prev.brands.map((b) => b.key));
  const added = file.brands.filter((b) => !prevKeys.has(b.key));
  console.log(`지난 파일 ${prev.brands.length}곳 → 이번 ${file.brands.length}곳: 새로 ${added.length}, 이름 바뀜 ${carried.renamed.length}, 명단에서 빠짐 ${carried.kept.length}`);
  for (const b of added) console.log(`  새로: ${b.key} ${b.name}`);
  for (const r of carried.renamed) console.log(`  이름 바뀜(같은 key, 지난 이름은 aliases): ${r.key} ${r.from} → ${r.to}`);
  for (const b of carried.kept) console.log(`  명단에서 빠짐(지우지 않고 파일에 둠): ${b.key} ${b.name}`);
}
