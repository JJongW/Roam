/**
 * 부스 고치기 `booth-fix.v1` — 인입(intake.v1)이 못 하는 부스 본체 수정을 사람이 손으로 돌릴 때 쓴다.
 * 순수. DB도 네트워크도 안 탄다(읽기와 쓰기는 scripts/booth-fix.ts).
 *
 * intake.v1은 빈 칸만 채우고 이미 있는 부스 이름을 바꾸지 않는다(plan.ts, 다르면 conflicts).
 * brand-fix.v1은 브랜드(exhibitor)와 참가 사실만 다룬다. 시설 부스는 브랜드가 없어 거기에 넣지 않았다.
 *  - renameFacility  시설 부스(kind facility) 이름을 바꾼다. company가 옛 이름과 같으면(인입이 이름으로 채운 값) 같이 바꾼다.
 *
 * 모든 작업은 "지금 값이 파일이 기대한 옛 값일 때만" 쓴다. 이미 새 값이면 same, 둘 다 아니면 conflict.
 * 결정 기록: docs/decisions/2026-12-12_새해준비상점-FNB-카페.md
 */
import { z } from "zod";

export const BOOTH_FIX_VERSION = "booth-fix.v1";

const name = z.string().trim().min(1).max(120);

const opSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("renameFacility"),
      key: z.string().min(1),
      /** 행사 안 부스 자연키. */
      code: z.string().trim().min(1).max(40),
      from: name,
      to: name,
    })
    .strict(),
]);
export type BoothFixOp = z.infer<typeof opSchema>;

export const boothFixFileSchema = z
  .object({
    version: z.literal(BOOTH_FIX_VERSION),
    exhibitionSlug: z.string().min(1),
    note: z.string().max(1000).optional(),
    ops: z.array(opSchema).min(1),
  })
  .strict();
export type BoothFixFile = z.infer<typeof boothFixFileSchema>;

export interface FixBooth {
  id: string;
  code: string;
  kind: string;
  name: string;
  company: string;
}

export interface BoothFixState {
  exhibitionId: string;
  /** 이 행사 부스, code로. 같은 code가 여럿이면 전부. */
  booths: Map<string, FixBooth[]>;
}

export type BoothFixAction = "write" | "same" | "conflict";

export interface BoothFixChange {
  what: string;
  from: unknown;
  to: unknown;
}

export interface PlannedBoothFix {
  op: BoothFixOp;
  action: BoothFixAction;
  message: string;
  changes: BoothFixChange[];
  /** 쓰기에 쓸 값. action이 write일 때만. expected는 compare-and-set 조건(읽은 값). */
  write?: {
    kind: "boothName";
    boothId: string;
    set: { name: string; company: string };
    expected: { name: string; company: string };
  };
}

export function planBoothFix(file: BoothFixFile, state: BoothFixState): PlannedBoothFix[] {
  return file.ops.map((op): PlannedBoothFix => {
    const base = { op, changes: [] as BoothFixChange[] };
    const found = state.booths.get(op.code) ?? [];
    if (found.length === 0) return { ...base, action: "conflict", message: `부스 ${op.code}가 ${file.exhibitionSlug}에 없어요` };
    if (found.length > 1) return { ...base, action: "conflict", message: `부스 ${op.code}가 ${found.length}개예요(하나여야 해요)` };
    const b = found[0];
    if (b.kind !== "facility") return { ...base, action: "conflict", message: `부스 ${op.code}는 시설이 아니에요(kind ${b.kind})` };

    // company는 인입이 이름으로 채운 값일 때(옛 이름과 같을 때)만 따라 바꾼다. 손으로 쓴 다른 값은 둔다.
    const company = b.company === op.from ? op.to : b.company;
    if (b.name === op.to && company === b.company) return { ...base, action: "same", message: `이미 ${op.to}예요` };
    if (b.name !== op.from && b.name !== op.to)
      return { ...base, action: "conflict", message: `이름이 ${b.name}예요(파일은 ${op.from} → ${op.to})` };

    const changes: BoothFixChange[] = [];
    if (b.name !== op.to) changes.push({ what: "booth.name", from: b.name, to: op.to });
    if (company !== b.company) changes.push({ what: "booth.company", from: b.company, to: company });
    return {
      ...base,
      action: "write",
      message: `${op.code}(${b.id}) ${op.from} → ${op.to}`,
      changes,
      write: {
        kind: "boothName",
        boothId: b.id,
        set: { name: op.to, company },
        expected: { name: b.name, company: b.company },
      },
    };
  });
}

export function summarizeBoothFix(plans: PlannedBoothFix[]): Record<BoothFixAction, number> {
  const s: Record<BoothFixAction, number> = { write: 0, same: 0, conflict: 0 };
  for (const p of plans) s[p.action]++;
  return s;
}
