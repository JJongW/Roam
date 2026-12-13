#!/usr/bin/env node
// 앱 안 로미 말 라이브러리(웹 생성본)를 Roam-design의 **고정한 커밋**에서 그대로 복사한다.
// 원천은 Roam-design `docs/content/romi-lines/`이고 웹 생성본은 `dist/web/romi-lines/romi-lines.ts`다(2026-12-13 Ted).
// 로미 문구는 이 사본에서만 읽는다(하드코딩 금지). 런타임에 Roam-design을 읽지 않는다.
//
//   npm run romi-lines:sync                  romi-lines.source.json의 commit에서 받아 쓰고 sha256을 적는다
//   npm run romi-lines:check                 받은 파일과 레포 사본을 바이트까지 비교한다(쓰지 않는다)
//   npm run romi-lines:sync -- --commit <sha>  고정 커밋을 바꾸고 받는다
//
// 원천 찾는 길(ROAM_DESIGN_DIR, 옆 체크아웃, gh)과 "커밋으로만 읽기"는 tokens-sync.mjs와 같다.
// 결정: docs/decisions/2026-12-13_UI28-로미-다시-웹.md
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readPinned, sha256 } from "./tokens-sync.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "src/lib/romi/romi-lines.source.json");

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
      console.error(`✗ ${source.to} 이 Roam-design ${source.commit.slice(0, 7)}:${source.from} 과 달라요. npm run romi-lines:sync`);
      process.exit(1);
    }
    if (source.sha256 !== sha256(upstream)) {
      console.error(`✗ romi-lines.source.json의 sha256이 낡았어요. npm run romi-lines:sync`);
      process.exit(1);
    }
    console.log(`✓ ${source.to}`);
    return;
  }
  if (!upstream.toString("utf8").includes("export function pickRomiLine")) {
    console.error("✗ 받은 파일에 pickRomiLine이 없어요. 경로나 커밋을 확인해 주세요.");
    process.exit(2);
  }
  writeFileSync(target, upstream);
  source.sha256 = sha256(upstream);
  writeFileSync(SOURCE, JSON.stringify(source, null, 2) + "\n");
  console.log(`${same ? "=" : "↻"} ${source.to}  ← ${source.commit.slice(0, 7)}:${source.from}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
