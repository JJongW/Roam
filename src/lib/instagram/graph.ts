import { env, hasSupabase } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/server";
import { createTokenStore, loadIgToken } from "./token";

/**
 * Instagram API(Instagram 로그인) 호출. 호스트는 graph.instagram.com —
 * Facebook 로그인 계열(graph.facebook.com)과 토큰이 호환되지 않는다.
 */
function baseUrl(): string {
  return `https://graph.instagram.com/${env.IG_GRAPH_VERSION ?? "v23.0"}`;
}

interface GraphError {
  error?: { message?: string; code?: number };
}

/** 갱신된 토큰(ig_token) > env 토큰 — token.ts. */
function accessToken(): Promise<string | undefined> {
  return loadIgToken(hasSupabase ? createTokenStore(createServiceClient()) : null, env.IG_ACCESS_TOKEN);
}

async function post(path: string, body: unknown): Promise<unknown> {
  const token = await accessToken();
  const res = await fetch(`${baseUrl()}/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  return readGraph(res);
}

/** 토큰은 헤더로만 보낸다 — 주소에 넣지 않아 오류 문장이나 로그에 섞이지 않는다. */
async function get(path: string): Promise<unknown> {
  const token = await accessToken();
  if (!token) throw new Error("Instagram 토큰이 없어요");
  const res = await fetch(`${baseUrl()}/${path}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  return readGraph(res);
}

async function readGraph(res: Response): Promise<unknown> {
  // 실패 응답도 JSON이 아닐 수 있다(게이트웨이 HTML 등) — 파싱 실패는 빈 객체로 본다.
  const json = (await res.json().catch(() => ({}))) as GraphError;
  if (!res.ok || json.error) {
    const message = json.error?.message ?? res.statusText;
    const code = json.error?.code ?? "?";
    throw new Error(`Instagram API ${res.status}: ${message} (code ${code})`);
  }
  return json;
}

/**
 * 댓글 단 사람에게 DM(Private Reply)을 보낸다. 댓글당 한 번, 댓글 작성 후 7일 안에만
 * 가능하다. https://developers.facebook.com/docs/instagram-platform/private-replies/
 */
export async function sendPrivateReply(commentId: string, text: string): Promise<void> {
  await post(`${env.IG_USER_ID}/messages`, {
    recipient: { comment_id: commentId },
    message: { text },
  });
}

/** 댓글에 공개 답글을 단다. */
export async function replyToComment(commentId: string, text: string): Promise<void> {
  await post(`${commentId}/replies`, { message: text });
}

/**
 * 게시물 캡션을 읽는다(`GET {media-id}?fields=caption`). 캡션이 없는 게시물은 빈 글.
 * 댓글 DM 규칙의 captionIncludes 판단에 쓴다. 웹훅은 caption.ts 캐시를 거쳐 부른다.
 */
export async function fetchMediaCaption(mediaId: string): Promise<string> {
  const json = (await get(`${encodeURIComponent(mediaId)}?fields=caption`)) as { caption?: unknown };
  return typeof json.caption === "string" ? json.caption : "";
}
