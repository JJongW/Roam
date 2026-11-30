#!/usr/bin/env node
// 인스타 댓글 자동 DM 규칙을 Roam-design의 **고정한 커밋**에서 그대로 복사한다.
// 규칙 원천은 Roam-design `docs/content/instagram/comment-dm-rules.json`이다(2026-11-30 Ted).
// 웹훅은 이 레포(Vercel)에서 돌고, 런타임에 Roam-design을 읽지 않는다.
//
//   npm run dm-rules:sync                  dm-rules.source.json의 commit에서 받아 쓰고 sha256을 적는다
//   npm run dm-rules:check                 받은 파일과 레포 사본을 바이트까지 비교한다(쓰지 않는다)
//   npm run dm-rules:sync -- --commit <sha>  고정 커밋을 바꾸고 받는다
//
// 원천 찾는 길(ROAM_DESIGN_DIR, 옆 체크아웃, gh)과 "커밋으로만 읽기"는 tokens-sync.mjs와 같다.
// 결정: docs/decisions/2026-11-30_댓글-DM-규칙-Roam-design에서-받기.md
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readPinned, sha256 } from "./tokens-sync.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "src/lib/instagram/dm-rules.source.json");

function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const ci = args.indexOf("--commit");
  const source = JSON.parse(readFileSync(SOURCE, "utf8"));
  if (ci !== -1) {
    const next = args[ci + 1];
    if (!/^[0-9a-f]{40}$/.test(next ?? "")) {
      console.error("--commit 에는 40자리 커밋 해시를 준다(브랜치 이름 금지 — 고정이 목적이다).");
      process.exit(2);
    }
    source.commit = next;
  }

  const upstream = readPinned(source.repo, source.commit, source.from);
  if (!upstream) {
    console.error(`✗ ${source.from}@${source.commit.slice(0, 7)} 을 읽지 못했어요. ROAM_DESIGN_DIR 또는 gh 로그인을 확인해 주세요.`);
    process.exit(2);
  }
  const target = join(ROOT, source.to);
  const local = existsSync(target) ? readFileSync(target) : null;
  const same = local !== null && Buffer.compare(local, upstream) === 0;

  if (check) {
    if (!same) {
      console.error(`✗ ${source.to} 이 Roam-design ${source.commit.slice(0, 7)}:${source.from} 과 달라요. npm run dm-rules:sync`);
      process.exit(1);
    }
    if (source.sha256 !== sha256(upstream)) {
      console.error(`✗ dm-rules.source.json의 sha256이 낡았어요. npm run dm-rules:sync`);
      process.exit(1);
    }
    console.log(`✓ ${source.to}`);
    return;
  }
  JSON.parse(upstream.toString("utf8")); // 깨진 JSON이면 여기서 멈춘다
  writeFileSync(target, upstream);
  source.sha256 = sha256(upstream);
  writeFileSync(SOURCE, JSON.stringify(source, null, 2) + "\n");
  console.log(`${same ? "=" : "↻"} ${source.to}  ← ${source.commit.slice(0, 7)}:${source.from}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
