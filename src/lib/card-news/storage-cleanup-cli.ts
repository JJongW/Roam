// `npm run storage:cleanup`의 본체. 연결(Supabase)은 deps로 받는다 — 기본이 드라이런이라
// "드라이런은 아무것도 지우지 않는다"를 테스트로 지키기 위해서다. 실제 연결은 scripts/storage-cleanup.ts가 넣는다.
import { formatBytes, runStorageCleanup, type CleanupData, type CleanupStorage } from "./storage-cleanup";

export interface CleanupCliArgs {
  apply: boolean;
  /** --apply일 때 한 번에 지울 최대 개수. */
  limit?: number;
  /** 지울 목록을 줄마다 찍는다(기본은 처음 50줄). */
  all: boolean;
  /** 이 시각인 것처럼(규칙 확인용). */
  now?: string;
}

export function parseCleanupArgs(argv: string[]): CleanupCliArgs | { error: string } {
  const args: CleanupCliArgs = { apply: false, all: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") continue;
    if (a === "--apply") args.apply = true;
    else if (a === "--all") args.all = true;
    else if (a === "--limit") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) return { error: "--limit은 1 이상의 정수로 적어 주세요" };
      args.limit = n;
    } else if (a === "--now") {
      const v = argv[++i];
      if (!v || !Number.isFinite(Date.parse(v))) return { error: "--now는 ISO 시각으로 적어 주세요" };
      args.now = v;
    } else return { error: `모르는 옵션이에요: ${a}` };
  }
  // 다른 시각으로 규칙을 맞춰 보는 것은 확인용이다. 그 시각으로 실제로 지우면 아직 남겨야 할 사진이 지워질 수 있다.
  if (args.now && args.apply) return { error: "--now는 드라이런에서만 쓸 수 있어요. --apply와 같이 쓰지 말아 주세요" };
  return args;
}

const SHOW = 50;

export async function runCleanupCli(
  argv: string[],
  deps: { storage: CleanupStorage; data: CleanupData; out: (line: string) => void; now: () => Date },
): Promise<number> {
  const { out } = deps;
  const args = parseCleanupArgs(argv);
  if ("error" in args) {
    out(`✗ ${args.error}`);
    out("쓰는 법: npm run storage:cleanup -- [--apply] [--limit <개수>] [--all] [--now <ISO>]");
    return 1;
  }
  const now = args.now ? new Date(args.now) : deps.now();
  const r = await runStorageCleanup({ storage: deps.storage, data: deps.data, now, apply: args.apply, limit: args.limit });

  for (const b of r.missingBuckets) out(`! 버킷 ${b}가 없어 건너뛰었어요`);
  out(`살펴본 사진 ${r.scanned}개, 남기는 사진 ${r.keptLinked + r.keptUnlinked}개(편과 이어짐 ${r.keptLinked}, 편을 모르고 30일 안 ${r.keptUnlinked})`);
  out(`지울 대상 ${r.candidates.length}개, ${formatBytes(r.candidateBytes)}`);
  const shown = args.all ? r.candidates : r.candidates.slice(0, SHOW);
  for (const c of shown) {
    const why = c.reason === "posted" ? `게시 7일 지남 ${c.episode}` : "편 모름, 30일 지남";
    out(`  ${c.bucket}/${c.path}  ${c.size === null ? "?" : formatBytes(c.size)}  ${why}`);
  }
  if (shown.length < r.candidates.length) out(`  … 나머지 ${r.candidates.length - shown.length}개는 --all로 볼 수 있어요`);

  if (!args.apply) {
    out("드라이런이라 아무것도 지우지 않았어요. 지우려면 --apply를 붙여 주세요.");
    return 0;
  }
  out(`${r.removed}개를 지웠어요(${formatBytes(r.removedBytes)})${r.deferred ? `. 상한에 걸려 ${r.deferred}개는 다음에 지워요` : ""}`);
  return 0;
}
