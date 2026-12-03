// Roam-design taxonomy/ 폴더에서 읽을 파일을 고른다(노드 전용, 불러오기 스크립트와 맥 워커가 쓴다).
// #73 모양 그대로 읽는다(12-03 헤더 결정):
//   what.json, form/*.json = 생성된 태그 파일. 이것만 읽는다.
//   manifest.json          = 버전만 읽는다(파일 목록과 수는 안 본다).
//   src/                   = 사람이 고치는 원천(생성 전). 읽지 않는다.
// 숨김 파일과 외장 디스크의 ._ 파일은 거른다.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { TaxonomyFileInput } from "./taxonomy-file";

export interface TaxonomyDirRead {
  files: TaxonomyFileInput[];
  /** manifest.json의 version. 없으면 null. */
  manifestVersion: string | null;
  /** 읽을 수 없는 파일 등. 하나라도 있으면 불러오기는 멈춘다. */
  errors: string[];
}

function readJson(path: string, errors: string[]): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (e) {
    errors.push(`${path}: JSON을 읽지 못했어요(${e instanceof Error ? e.message : String(e)})`);
    return null;
  }
}

export function readTaxonomyDir(dir: string): TaxonomyDirRead {
  const errors: string[] = [];
  const files: TaxonomyFileInput[] = [];
  const what = join(dir, "what.json");
  if (existsSync(what)) {
    const json = readJson(what, errors);
    if (json != null) files.push({ path: what, json });
  } else errors.push(`${what}가 없어요`);
  const formDir = join(dir, "form");
  if (existsSync(formDir) && statSync(formDir).isDirectory()) {
    for (const name of readdirSync(formDir).sort()) {
      if (name.startsWith(".") || !name.endsWith(".json")) continue;
      const p = join(formDir, name);
      if (!statSync(p).isFile()) continue;
      const json = readJson(p, errors);
      if (json != null) files.push({ path: p, json });
    }
  } else errors.push(`${formDir} 폴더가 없어요`);

  let manifestVersion: string | null = null;
  const manifest = join(dir, "manifest.json");
  if (existsSync(manifest)) {
    const m = readJson(manifest, errors) as { version?: unknown } | null;
    if (m && typeof m.version === "string" && m.version.trim()) manifestVersion = m.version.trim();
  }
  return { files, manifestVersion, errors };
}
