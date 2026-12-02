// App Store Connect API로 새 TestFlight 빌드 번호를 읽는다. 읽기만 한다.
//
// 키는 env 이름만 정한다: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH(.p8 파일 경로). 하나라도 없으면 이 칸을 건너뛴다.
// 키 파일 내용은 서명에만 쓰고 로그나 오류 문장에 절대 넣지 않는다.
// 앱은 번들 id로 찾는다(기본 jw.romi.Roam, ASC_BUNDLE_ID로 바꾼다). ASC_APP_ID가 있으면 찾지 않고 그 값을 쓴다.
import { createPrivateKey, sign } from "node:crypto";
import type { TestflightBuild } from "./format";

export const ASC_ENV = ["ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY_PATH"] as const;
export const DEFAULT_BUNDLE_ID = "jw.romi.Roam";
const API = "https://api.appstoreconnect.apple.com/v1";

type Env = Record<string, string | undefined>;

/** 비어 있는 env 이름. 비어 있지 않으면 이 칸을 읽는다. */
export function missingAscEnv(env: Env): string[] {
  return ASC_ENV.filter((k) => !env[k]);
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");

/** ES256 JWT(20분). 키 내용은 이 함수 밖으로 나가지 않는다. */
export function ascToken(input: { keyId: string; issuerId: string; privateKeyPem: string; nowSec: number }): string {
  const header = b64url(JSON.stringify({ alg: "ES256", kid: input.keyId, typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iss: input.issuerId, iat: input.nowSec, exp: input.nowSec + 20 * 60, aud: "appstoreconnect-v1" }));
  const data = `${header}.${payload}`;
  const sig = sign("sha256", Buffer.from(data), { key: createPrivateKey(input.privateKeyPem), dsaEncoding: "ieee-p1363" });
  return `${data}.${b64url(sig)}`;
}

interface BuildsResponse {
  data?: { id: string; attributes?: { version?: string; uploadedDate?: string; processingState?: string }; relationships?: { preReleaseVersion?: { data?: { id: string } | null } } }[];
  included?: { id: string; type: string; attributes?: { version?: string } }[];
}

/** 응답 → since 뒤에 올라간 빌드(올린 순). 처리에 실패한 빌드는 뺀다. 순수. */
export function buildsSince(res: BuildsResponse, since: string): TestflightBuild[] {
  const versions = new Map((res.included ?? []).filter((i) => i.type === "preReleaseVersions").map((i) => [i.id, i.attributes?.version ?? null]));
  return (res.data ?? [])
    .filter((b) => b.attributes?.uploadedDate && Date.parse(b.attributes.uploadedDate) > Date.parse(since))
    .filter((b) => !["FAILED", "INVALID"].includes(b.attributes?.processingState ?? ""))
    .map((b) => ({
      id: b.id,
      build: b.attributes?.version ?? "?",
      version: versions.get(b.relationships?.preReleaseVersion?.data?.id ?? "") ?? null,
      uploadedAt: b.attributes!.uploadedDate!,
    }))
    .sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt));
}

export async function readTestflightBuilds(input: {
  env: Env;
  since: string;
  readKey: (path: string) => string;
  fetch?: typeof fetch;
  nowSec?: number;
}): Promise<TestflightBuild[]> {
  const doFetch = input.fetch ?? fetch;
  const token = ascToken({
    keyId: input.env.ASC_KEY_ID!,
    issuerId: input.env.ASC_ISSUER_ID!,
    privateKeyPem: input.readKey(input.env.ASC_KEY_PATH!),
    nowSec: input.nowSec ?? Math.floor(Date.now() / 1000),
  });
  const get = async <T>(path: string): Promise<T> => {
    const res = await doFetch(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } });
    // 응답 본문은 싣지 않는다(상태 코드만). 오류 본문에 요청 정보가 되돌아올 수 있다.
    if (!res.ok) throw new Error(`App Store Connect ${path.split("?")[0]} http_${res.status}`);
    return (await res.json()) as T;
  };
  let appId = input.env.ASC_APP_ID;
  if (!appId) {
    const bundle = input.env.ASC_BUNDLE_ID || DEFAULT_BUNDLE_ID;
    const apps = await get<{ data?: { id: string }[] }>(`/apps?filter[bundleId]=${encodeURIComponent(bundle)}&limit=1`);
    appId = apps.data?.[0]?.id;
    if (!appId) throw new Error(`App Store Connect에서 앱을 찾지 못했어요(${bundle})`);
  }
  const res = await get<BuildsResponse>(
    `/builds?filter[app]=${encodeURIComponent(appId)}&sort=-uploadedDate&limit=20&include=preReleaseVersion&fields[builds]=version,uploadedDate,processingState,preReleaseVersion&fields[preReleaseVersions]=version`,
  );
  return buildsSince(res, input.since);
}
