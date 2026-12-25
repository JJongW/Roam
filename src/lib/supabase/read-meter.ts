// 한 회차가 운영 DB에서 얼마나 읽는지 잰다(요청 수, 줄 수, 응답 바이트). 맥 워커의 --measure가 쓴다.
// 2026-12-22 Ted 결정(점검비버 다시 켜기 전 읽기량 재기). 설계: docs/decisions/2026-12-22_비버-부엉이-1차.md
//
// 어떻게: 프로세스의 globalThis.fetch를 감싸 Supabase 주소로 가는 요청만 센다. supabase-js는 createClient 때 전역 fetch를
// 잡으므로 클라이언트를 만들기 전에 install해야 한다(워커는 저장소를 처음 쓸 때 만든다).
// - bytes: 풀린 응답 본문 길이. 전송량(egress)은 gzip 뒤라 이보다 작다. content-length가 있으면 wireBytes에 따로 더한다.
// - rows: content-range(…/총수)가 아니라 실제로 받은 줄 수. 본문이 JSON 배열이면 그 길이, 객체면 1, count head면 0.
// 값은 출력하지 않는다. 표 이름과 숫자만 남긴다(주소의 쿼리 문자열은 버린다).

export interface MeterEntry {
  method: string;
  /** /rest/v1/<표> 의 표 이름. 그 밖(storage, auth)은 경로 첫 두 칸. */
  table: string;
  status: number;
  rows: number;
  bytes: number;
}

export interface MeterSummary {
  requests: number;
  rows: number;
  bytes: number;
  /** content-length 헤더가 있던 응답의 바이트 합(전송된 크기에 가깝다). 헤더가 없던 응답은 빠진다. */
  wireBytes: number;
  byTable: { table: string; requests: number; rows: number; bytes: number }[];
}

export function tableOf(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return "?";
  }
  const rest = path.match(/\/rest\/v1\/([^/?]+)/);
  if (rest) return rest[1];
  return path.split("/").filter(Boolean).slice(0, 2).join("/") || "/";
}

/** 응답 본문에서 받은 줄 수. JSON 배열이면 길이, 객체면 1, 비었으면 0. */
export function rowsOf(body: string): number {
  const t = body.trim();
  if (!t) return 0;
  if (t.startsWith("[")) {
    try {
      const v = JSON.parse(t) as unknown;
      return Array.isArray(v) ? v.length : 1;
    } catch {
      return 0;
    }
  }
  return t.startsWith("{") ? 1 : 0;
}

export function summarize(entries: MeterEntry[], wireBytes = 0): MeterSummary {
  const by = new Map<string, { table: string; requests: number; rows: number; bytes: number }>();
  for (const e of entries) {
    const cur = by.get(e.table) ?? { table: e.table, requests: 0, rows: 0, bytes: 0 };
    cur.requests += 1;
    cur.rows += e.rows;
    cur.bytes += e.bytes;
    by.set(e.table, cur);
  }
  return {
    requests: entries.length,
    rows: entries.reduce((s, e) => s + e.rows, 0),
    bytes: entries.reduce((s, e) => s + e.bytes, 0),
    wireBytes,
    byTable: [...by.values()].sort((a, b) => b.bytes - a.bytes || b.requests - a.requests),
  };
}

export interface ReadMeter {
  entries: MeterEntry[];
  summary(): MeterSummary;
  uninstall(): void;
}

/**
 * 전역 fetch를 감싼다. baseUrl(Supabase 주소)로 시작하는 요청만 센다. 다른 요청(슬랙)은 그대로 지나간다.
 * target은 시험용(기본 globalThis).
 */
export function installReadMeter(baseUrl: string, target: { fetch: typeof fetch } = globalThis): ReadMeter {
  const original = target.fetch;
  const base = baseUrl.replace(/\/+$/, "");
  const entries: MeterEntry[] = [];
  let wire = 0;
  const wrapped: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const res = await original(input, init);
    if (!base || !url.startsWith(base)) return res;
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    const body = await res.clone().text();
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > 0) wire += len;
    entries.push({ method, table: tableOf(url), status: res.status, rows: method === "HEAD" ? 0 : rowsOf(body), bytes: Buffer.byteLength(body) });
    return res;
  };
  target.fetch = wrapped;
  return {
    entries,
    summary: () => summarize(entries, wire),
    uninstall: () => {
      if (target.fetch === wrapped) target.fetch = original;
    },
  };
}

/** 로그 한 줄용. KB는 소수 한 자리. */
export function meterLine(s: MeterSummary): Record<string, unknown> {
  const kb = (n: number) => Math.round(n / 102.4) / 10;
  return {
    requests: s.requests,
    rows: s.rows,
    kb: kb(s.bytes),
    wireKb: kb(s.wireBytes),
    byTable: s.byTable.map((t) => `${t.table} ${t.requests}번 ${t.rows}줄 ${kb(t.bytes)}KB`),
  };
}
