/**
 * VOC 고르기 — Ted 맥에서 15분마다 돌며 VOC 빈칸을 맥의 claude -p(구독)로 채운다(2026-12-08 Ted, PRD 인터뷰 9와 16).
 * 설계: docs/decisions/2026-12-09_VOC-인스타-댓글-저장과-고르기.md
 *
 *   npm run voc                 드라이런(기본): claude에 묻고 고른 결과를 찍기만 한다. 운영 DB에 쓰지 않는다
 *   npm run voc -- --apply      고른 결과를 쓴다(launchd kr.roam.voc, 15분마다)
 *
 * 하는 일(빈칸 채우기라 승인 없이 자동, PRD 인터뷰 5와 9):
 *  - 인스타 댓글: 웹훅이 저장한 댓글(0097 ig_comment) 가운데 아직 안 읽은 것을 묻고, 질문이나 불편이면 원문 그대로 VOC로 옮긴다.
 *  - 브랜드 답장(0098): 우편펭귄 받은 글에서 서비스 칭찬이나 불편 문장만 원문 그대로 VOC로. 허락과 사진 얘기는 브랜드 연락에만.
 *  - 방문객 메일(0098): 현황판 연락처에 없는 메일(voc_mail)을 방문객, 브랜드, 그 밖으로 가르고 방문객 메일만 VOC로.
 * 원문은 고치지 않는다. claude 플래그는 우편펭귄과 같다(lib/penguin/claude.ts: 도구 0, MCP 0, 빈 임시 폴더, stdin, 비밀값 없는 env).
 * 로그에는 id와 결과만 남긴다(댓글 본문과 계정은 쓰지 않는다).
 */
import { config as loadEnv } from "dotenv";
import { runWithHeartbeat } from "./heartbeat";

// 맨 Node라 .env를 직접 읽는다. repositories가 env를 읽기 전이어야 한다(penguin.ts와 같은 이유).
loadEnv({ quiet: true });
process.env.ROAM_WORKER = "1";

const APPLY = process.argv.includes("--apply");

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

async function main() {
  const { getRepository } = await import("@/lib/repositories");
  const { createClaudeCliWriter } = await import("@/lib/penguin/claude");
  const { VOC_SYSTEM } = await import("@/lib/voc/ai");
  const { runVocPass, vocPassFailed, vocPassSummary } = await import("@/lib/voc/pass");
  const { getPenguinStore } = await import("@/lib/penguin/store");
  const { loadBoardEntries } = await import("@/lib/penguin/inbox");
  const { todayISO } = await import("@/lib/exhibition/current");
  const repo = await getRepository();
  log(APPLY ? "VOC 고르기 시작" : "VOC 고르기 드라이런(운영 DB에 쓰지 않아요)", { repo: repo.mode });
  // 브랜드 이름은 현황판 줄(우편펭귄이 받은 글을 붙인 곳)에서, 행사 slug는 행사 목록에서 읽는다. 못 읽으면 보낸 곳과 "행사 없음".
  const fairs = (await repo.listExhibitions({ limit: 1000, includeUnpublished: true })).data;
  const slugById = new Map(fairs.map((f) => [f.id, f.slug]));
  const nameByParticipant = new Map<string, string>();
  try {
    for (const e of await loadBoardEntries(repo, todayISO())) nameByParticipant.set(e.row.ref.participantId, e.row.name);
  } catch (e) {
    log("현황판을 못 읽어 브랜드 이름 대신 보낸 곳을 써요", { error: e instanceof Error ? e.message.split("\n")[0] : String(e) });
  }
  const report = await runVocPass({
    repo,
    ask: createClaudeCliWriter({ systemPrompt: VOC_SYSTEM }),
    apply: APPLY,
    log,
    inbound: getPenguinStore(),
    brandName: (id) => nameByParticipant.get(id) ?? null,
    fairSlug: (id) => slugById.get(id) ?? null,
  });
  const summary = vocPassSummary(report);
  log("VOC 고르기 끝", { summary });
  // 단계 실패나 claude가 한 묶음도 못 읽은 회차는 실패로 남긴다(자동화 화면). 이미 쓴 것은 그대로 둔다.
  if (vocPassFailed(report)) throw new Error(summary);
  return summary;
}

// 드라이런은 자동화 화면 기록을 남기지 않는다.
void runWithHeartbeat("voc", main, { skip: !APPLY }).catch((e) => {
  console.error(e);
  process.exit(1);
});
