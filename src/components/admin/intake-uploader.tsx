"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, Loader2, AlertTriangle, Check } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { checkIntakeFile, INTAKE_FILE_KIND_LABEL, type IntakeFileIssue } from "@/lib/intake/schema";
import type { ExhibitionPlan } from "@/lib/intake/exhibition-file";
import type { IntakePlan } from "@/lib/intake/plan";
import type { BrandsPlan } from "@/lib/intake/brands-plan";
import type { BrandsApplyResult } from "@/lib/intake/brands-apply";
import type { BoothsApplyResult } from "@/lib/intake/apply-booths";
import {
  boothsRound,
  brandsRound,
  decideNext,
  mergeBooths,
  mergeBrands,
  type ApplyRound,
} from "@/lib/intake/apply-progress";
import { BrandsIntakePreview } from "@/components/admin/brands-intake-preview";
import { ExhibitionIntakePreview } from "@/components/admin/exhibition-intake-preview";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";

interface BrandsResponse {
  kind: "brands";
  plan: BrandsPlan;
  applied: BrandsApplyResult | null;
}

interface ExhibitionResponse {
  kind: "exhibition";
  plan: ExhibitionPlan;
  applied: { id: string; slug: string } | null;
}

interface IntakeResponse {
  kind: "booths";
  plan: IntakePlan;
  applied: BoothsApplyResult | null;
  /** 부스는 다 들어갔지만 브랜드 잇기와 이월이 다음 호출로 미뤄졌다(route.ts). */
  followupsPending?: boolean;
}

type AnyResponse = IntakeResponse | BrandsResponse | ExhibitionResponse;

/** 적용을 이어 부르는 동안과 끝난 뒤 화면에 보이는 상태. */
type ApplyStatus =
  | { state: "running"; left: number | null; rounds: number }
  | { state: "done"; rounds: number }
  | { state: "stuck"; left: number }
  | { state: "interrupted"; message: string };

export function IntakeUploader() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [raw, setRaw] = useState<unknown>(null);
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<IntakeResponse | BrandsResponse | ExhibitionResponse | null>(null);
  const [invalid, setInvalid] = useState<{ title: string; issues: IntakeFileIssue[] } | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<ApplyStatus | null>(null);

  async function pick(file: File) {
    setResult(null);
    setInvalid(null);
    setStatus(null);
    setFileName(file.name);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast.error("JSON으로 읽을 수 없는 파일이에요");
      return;
    }
    // 서버에 보내기 전에 여기서 한 번 거른다 — 형식이 틀린 걸 왕복시킬 이유가 없다.
    // version이 1이면 부스(intake.v1), "brands.v1"이면 브랜드 먼저 인입, "exhibition.v1"이거나 version 없이
    // slug가 있으면 행사 행이다. 드라이런 스크립트와 같은 검사 함수(lib/intake/schema.ts checkIntakeFile).
    const check = checkIntakeFile(parsed);
    if (!check.ok) {
      const title = check.kind ? `${INTAKE_FILE_KIND_LABEL[check.kind]} 형식이 안 맞아요` : "모르는 파일이에요";
      setInvalid({ title, issues: check.issues });
      toast.error(`${title}. 틀린 칸 ${check.issues.length}곳`);
      return;
    }
    setRaw(check.file);
    await send(check.file, false, false);
  }

  /** 미리보기(apply=false). 체크 상자를 바꿀 때도 이걸 다시 부른다. */
  async function send(file: unknown, apply: boolean, ow: boolean) {
    if (apply) return applyAll(file, ow);
    setBusy(true);
    try {
      const res = await api.post<AnyResponse>("/api/admin/intake", { file, apply: false, overwrite: ow });
      setResult(res);
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.message : "인입에 실패했어요");
    } finally {
      setBusy(false);
    }
  }

  /**
   * 적용. 서버는 시간 예산 안에서만 쓰고 남은 수를 돌려준다(lib/intake/apply-budget.ts). 남은 게 0이 될 때까지
   * 같은 파일로 다시 부르고, 결과는 합쳐서 보인다. 끝나면(멈추거나 끊겨도) 미리보기를 다시 불러 지금 운영에
   * 실제로 남은 것을 보인다 — 적용 전 계획 숫자가 그대로 남아 다 된 것처럼 보이지 않게(2026-12-16).
   */
  async function applyAll(file: unknown, ow: boolean) {
    setBusy(true);
    setStatus({ state: "running", left: null, rounds: 0 });
    let booths: BoothsApplyResult | null = null;
    let brands: BrandsApplyResult | null = null;
    let kind: "booths" | "brands" | null = null;
    let rounds = 0;
    try {
      for (;;) {
        const res = await api.post<AnyResponse>("/api/admin/intake", { file, apply: true, overwrite: ow });
        rounds += 1;
        if (res.kind === "exhibition") {
          setResult(res);
          setStatus(null);
          toast.success(`행사 행을 만들었어요(${res.applied!.slug})`);
          // 위 "올릴 파일" 목록이 서버에서 다시 세도록.
          router.refresh();
          return;
        }
        let round: ApplyRound;
        if (res.kind === "brands") {
          kind = "brands";
          brands = mergeBrands(brands, res.applied!);
          round = brandsRound(res.applied!);
          setResult({ ...res, applied: brands });
        } else {
          kind = "booths";
          booths = mergeBooths(booths, res.applied!);
          round = boothsRound(res.applied!, !!res.followupsPending);
          setResult({ ...res, applied: booths });
        }
        const next = decideNext(round, rounds);
        if (next === "continue") {
          setStatus({ state: "running", left: round.left, rounds });
          continue;
        }
        if (next === "stuck") {
          setStatus({ state: "stuck", left: round.left });
          toast.error(`${round.left}개 남았어요. 적용을 다시 눌러 이어서 적용해요`);
        } else {
          setStatus({ state: "done", rounds });
          if (kind === "brands" && brands) {
            toast.success(
              `다 적용했어요. 새 브랜드 ${brands.createdBrands}, 참가 사실 ${brands.createdParticipants}, 채운 칸 ${brands.filledFields}, 연결 확인 ${brands.createdCandidates ?? 0}${
                brands.failures.length ? `, 실패 ${brands.failures.length}` : ""
              }`,
            );
          } else if (booths) {
            toast.success(
              `다 적용했어요. 신규 ${booths.createdBooths}, 채움 ${booths.filledBooths}${
                booths.failures.length ? `, 실패 ${booths.failures.length}` : ""
              }`,
            );
          }
        }
        break;
      }
    } catch (e) {
      const why = e instanceof ApiClientError ? e.message : "응답이 오지 않았어요";
      setStatus({ state: "interrupted", message: why });
      toast.error("적용이 중간에 끊겼어요. 적용을 다시 눌러 이어서 적용해요");
    }
    // 지금 운영에 남은 것을 다시 센다. 실패해도 위 결과는 그대로 둔다.
    try {
      const fresh = await api.post<AnyResponse>("/api/admin/intake", { file, apply: false, overwrite: ow });
      if (fresh.kind === "brands") setResult({ ...fresh, applied: brands });
      else if (fresh.kind === "booths") setResult({ ...fresh, applied: booths });
    } catch {
      // 미리보기를 못 다시 세면 이전 계획이 남는다. 상태 안내가 이어서 적용하라고 알려 준다.
    } finally {
      setBusy(false);
    }
  }

  const plan = result?.kind === "booths" ? result.plan : undefined;
  const applied = result?.kind === "booths" ? result.applied : undefined;

  return (
    <div className="space-y-5">
      <Card className="flex flex-col gap-3 p-5">
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pick(f);
            e.target.value = "";
          }}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
            정규형 파일 선택
          </Button>
          {fileName && (
            <span className="text-sm text-muted-foreground">{fileName}</span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          좌표는 파일이 아니라 도면(FLOORPLANS)에서 부스 코드로 가져와요. 고르면
          바로 미리보기만 계산하고, 아무것도 쓰지 않아요.
        </p>
        <p className="text-sm text-muted-foreground">
          부스 번호가 나오기 전이면 브랜드 파일(brands.v1)부터 올려요. 브랜드와 참가 사실만
          만들고, 부스가 들어오면 그 브랜드에 이어져요.
        </p>
        <p className="text-sm text-muted-foreground">
          운영에 행사가 아직 없으면 행사 행 파일(data/exhibitions)을 먼저 올려요. 같은 주소 이름이 이미 있으면
          만들지 않아요.
        </p>
      </Card>

      {invalid && (
        <IssueList
          title={`${invalid.title}. 아무것도 보내지 않았어요`}
          rows={invalid.issues.map((i, n) => ({ key: `${i.path}-${n}`, text: i.path || "파일", detail: i.message }))}
          tone="bad"
        />
      )}

      {status && <ApplyStatusNote status={status} />}

      {result?.kind === "exhibition" && (
        <ExhibitionIntakePreview
          plan={result.plan}
          applied={result.applied}
          busy={busy}
          onApply={() => raw && void send(raw, true, false)}
        />
      )}

      {result?.kind === "brands" && (
        <BrandsIntakePreview
          plan={result.plan}
          applied={result.applied}
          busy={busy}
          onApply={() => raw && void send(raw, true, false)}
        />
      )}

      {plan && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="신규 부스" value={plan.creates.length} />
            <Stat label="채울 부스" value={plan.fills.length} />
            <Stat
              label="충돌"
              value={plan.conflicts.length}
              tone={plan.conflicts.length ? "warn" : undefined}
            />
            <Stat
              label="오류"
              value={plan.errors.length}
              tone={plan.errors.length ? "bad" : undefined}
            />
          </div>

          {(plan.reusedCategories?.length ?? 0) > 0 && (
            <Card className="flex flex-wrap items-center gap-2 p-4">
              <span className="text-sm font-bold">붙일 기존 분야</span>
              {plan.reusedCategories.map((c) => (
                <Chip key={c.slug}>
                  분야: {c.name} ({c.slug})
                </Chip>
              ))}
            </Card>
          )}

          {(plan.newHalls.length > 0 || plan.newCategories.length > 0) && (
            <Card className="flex flex-wrap items-center gap-2 p-4">
              <span className="text-sm font-bold">새로 만들 것</span>
              {plan.newHalls.map((h) => (
                <Chip key={h}>홀: {h}</Chip>
              ))}
              {plan.newCategories.map((c) => (
                <Chip key={c.slug}>
                  분야: {c.name} ({c.slug})
                </Chip>
              ))}
            </Card>
          )}

          <IssueList
            title={`오류 ${plan.errors.length}건 — 이 부스는 건너뛰어요`}
            rows={plan.errors.map((e) => ({ key: e.code, text: e.message }))}
            tone="bad"
          />
          <IssueList
            title={`충돌 ${plan.conflicts.length}건 — 기본은 쓰지 않아요`}
            rows={plan.conflicts.map((c, i) => ({
              key: `${c.code}-${c.field}-${i}`,
              text: `${c.code} / ${c.field}`,
              detail: `현재 ${JSON.stringify(c.current)} → 파일 ${JSON.stringify(
                c.incoming,
              )}`,
            }))}
            tone="warn"
          />
          <IssueList
            title={`경고 ${plan.warnings.length}건`}
            rows={plan.warnings.map((w, i) => ({ key: String(i), text: w }))}
            tone="warn"
          />

          <Card className="flex flex-col gap-3 p-5">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(e) => {
                  setOverwrite(e.target.checked);
                  if (raw) void send(raw, false, e.target.checked);
                }}
                className="size-4 accent-[var(--primary)]"
              />
              충돌도 덮어쓰기 — 사람이 쓴 값이 파일 값으로 바뀌어요
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => raw && void send(raw, true, overwrite)}
                disabled={
                  busy ||
                  (plan.creates.length === 0 && plan.fills.length === 0)
                }
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Check className="size-4" />
                )}
                적용
              </Button>
              <span className="text-sm text-muted-foreground">
                바뀌지 않는 부스 {plan.unchanged}곳
              </span>
            </div>
          </Card>

          {applied && (
            <Card className="flex flex-col gap-2 p-5">
              <p className="font-bold">
                적용됨 — 부스 신규 {applied.createdBooths}, 채움{" "}
                {applied.filledBooths}, 홀 {applied.createdHalls}, 분야{" "}
                {applied.createdCategories}
              </p>
              {(applied.remaining ?? 0) > 0 && (
                <p className="text-sm text-warning">
                  부스 {applied.remaining}곳이 아직 남았어요. 적용을 다시 눌러 이어서 적용해요
                </p>
              )}
              {applied.failures.length > 0 && (
                <ul className="space-y-1 text-sm text-destructive">
                  {applied.failures.map((f, i) => (
                    <li key={i}>
                      {f.code} — {f.message}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}

/** 적용이 어디까지 됐는지. 다 됐을 때만 "다 적용했어요"라고 말한다. 문구는 해요체(Roam-design 00_brand-rules.md §5). */
function ApplyStatusNote({ status }: { status: ApplyStatus }) {
  if (status.state === "running") {
    return (
      <Card className="flex items-center gap-2 p-4 text-sm">
        <Loader2 className="size-4 shrink-0 animate-spin" />
        {status.left == null
          ? "적용하고 있어요. 끝날 때까지 이 화면을 닫지 말아 주세요"
          : `적용하고 있어요. ${status.left}개 남았어요(${status.rounds}번째까지 썼어요). 이 화면을 닫지 말아 주세요`}
      </Card>
    );
  }
  if (status.state === "done") {
    return (
      <Card className="flex items-center gap-2 p-4 text-sm font-bold">
        <Check className="size-4 shrink-0" />
        다 적용했어요. 아래 미리보기는 적용한 뒤 다시 센 숫자예요
      </Card>
    );
  }
  return (
    <Card className="flex flex-col gap-1 p-4 text-sm">
      <p className="flex items-center gap-2 font-bold">
        <AlertTriangle className="size-4 shrink-0 text-warning" />
        {status.state === "stuck"
          ? `${status.left}개 남았어요. 적용을 다시 눌러 이어서 적용해요`
          : "적용이 중간에 끊겼어요. 적용을 다시 눌러 이어서 적용해요"}
      </p>
      <p className="text-muted-foreground">
        이미 쓴 것은 그대로 있고, 다시 적용하면 남은 것만 써요. 아래 미리보기는 지금 남은 숫자예요.
        {status.state === "interrupted" && ` (${status.message})`}
      </p>
    </Card>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "warn" | "bad";
}) {
  return (
    <Card className="p-4">
      <p
        className={
          tone === "bad"
            ? "text-2xl font-extrabold tabular text-destructive"
            : tone === "warn"
              ? "text-2xl font-extrabold tabular text-warning"
              : "text-2xl font-extrabold tabular"
        }
      >
        {value}
      </p>
      <p className="text-sm text-muted-foreground">{label}</p>
    </Card>
  );
}

function IssueList({
  title,
  rows,
  tone,
}: {
  title: string;
  rows: { key: string; text: string; detail?: string }[];
  tone: "warn" | "bad";
}) {
  if (rows.length === 0) return null;
  return (
    <Card className="flex flex-col gap-2 p-4">
      <p className="flex items-center gap-2 font-bold">
        <AlertTriangle
          className={
            tone === "bad"
              ? "size-4 shrink-0 text-destructive"
              : "size-4 shrink-0 text-warning"
          }
        />
        {title}
      </p>
      <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">
        {rows.map((r) => (
          <li key={r.key} className="border-b border-border pb-1 last:border-0">
            <span className="font-medium">{r.text}</span>
            {r.detail && (
              <span className="block text-muted-foreground">{r.detail}</span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
