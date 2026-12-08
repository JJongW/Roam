"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DEFAULT_THRESHOLDS, describeThresholds, type MetricThresholds } from "@/lib/admin/metric-thresholds";
import type { ThresholdsLoad } from "@/lib/admin/metric-alert-server";

/**
 * 나빠짐 기준(2026-12-08 Ted PRD 인터뷰 14: 기준 숫자는 코드 한 곳에 모으고 관리자에서 바꿀 수 있게).
 * 지표 화면, 홈 경고 줄, 지표부엉이 바로 알림, 분석 문장의 판단 보류가 이 값을 같이 쓴다.
 * 비율은 화면에서 %로 받고 저장은 0~1로 한다.
 */
type Field = { key: keyof MetricThresholds; label: string; unit: string; pct?: boolean; min: number; max: number };
const FIELDS: Field[] = [
  { key: "mapFailRate", label: "지도 열기 실패 비율", unit: "% 넘으면", pct: true, min: 1, max: 50 },
  { key: "heartDrop", label: "하트 비율, 직전 행사보다", unit: "% 넘게 낮으면", pct: true, min: 5, max: 90 },
  { key: "minSample", label: "최소 표본", unit: "명(번)", min: 5, max: 1000 },
  { key: "eventGapHours", label: "앱 이벤트 0건", unit: "시간 이어지면", min: 1, max: 12 },
  { key: "openHour", label: "운영 시작", unit: "시", min: 0, max: 23 },
  { key: "closeHour", label: "운영 끝", unit: "시", min: 1, max: 24 },
];

const toForm = (t: MetricThresholds) => Object.fromEntries(FIELDS.map((f) => [f.key, String(f.pct ? Math.round(t[f.key] * 1000) / 10 : t[f.key])])) as Record<keyof MetricThresholds, string>;

const SOURCE_TEXT: Record<ThresholdsLoad["source"], string> = {
  saved: "관리자에서 바꾼 값이에요",
  default: "기본값이에요",
  missing: "기본값이에요. 0094 적용 전이라 바꿔도 저장되지 않아요",
  error: "저장한 값을 읽지 못해 기본값으로 판정해요",
};

export function ThresholdSection({ load }: { load: ThresholdsLoad }) {
  const router = useRouter();
  const [form, setForm] = useState(() => toForm(load.thresholds));
  const [busy, setBusy] = useState(false);

  async function save(values: Record<keyof MetricThresholds, string>) {
    const body = Object.fromEntries(FIELDS.map((f) => [f.key, f.pct ? Number(values[f.key]) / 100 : Number(values[f.key])]));
    setBusy(true);
    try {
      await api.put("/api/admin/metrics/thresholds", body);
      toast.success("나빠짐 기준을 바꿨어요");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "바꾸지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="나빠짐 기준" className="grid gap-2 text-xs text-muted-foreground">
      <p>
        나빠짐 기준: {describeThresholds(load.thresholds)}. {SOURCE_TEXT[load.source]}
        {load.source === "saved" && load.updatedAt ? `(${load.updatedAt.slice(0, 10)} 바꿈)` : ""}. 넘으면 홈 경고 줄과
        지표부엉이 #지표에 바로 알려요(같은 경고는 하루 한 번).
      </p>
      <details className="rounded-xl border border-border bg-card px-4 py-3">
        <summary className="cursor-pointer font-semibold text-foreground">기준 바꾸기</summary>
        <form
          className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save(form);
          }}
        >
          {FIELDS.map((f) => (
            <label key={f.key} className="grid gap-1">
              <span className="font-semibold text-foreground">{f.label}</span>
              <span className="flex items-center gap-2">
                <Input
                  type="number"
                  inputMode="decimal"
                  min={f.min}
                  max={f.max}
                  step={f.pct ? 0.1 : 1}
                  required
                  value={form[f.key]}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  className="w-24"
                />
                <span>{f.unit}</span>
              </span>
            </label>
          ))}
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3">
            <Button type="submit" size="sm" disabled={busy}>
              저장
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void save(toForm(DEFAULT_THRESHOLDS))}>
              기본값으로
            </Button>
          </div>
        </form>
      </details>
    </section>
  );
}
