"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import {
  datesBetween,
  dayOf,
  describeDay,
  formatDayLines,
  normalizeVisitorInfo,
  parseDayLines,
  visitorInfoSchema,
  VISITOR_INFO_PENDING,
  VISITOR_INFO_TIMEZONE,
  type ExhibitionVisitorInfo,
  type VisitorSource,
} from "@/lib/exhibition/visitor-info";

const DEFAULT_SOURCE_LABEL = "공식 안내";

/** 출처 칸: 한 줄에 주소 하나, 주소 뒤에 이름을 적으면 이름(없으면 "공식 안내"). */
export function parseSourceLines(text: string): { sources: VisitorSource[]; errors: string[] } {
  const sources: VisitorSource[] = [];
  const errors: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [url, ...rest] = line.split(/\s+/);
    if (!/^https?:\/\/\S+$/.test(url)) {
      errors.push(`주소로 읽지 못했어요: ${line}`);
      continue;
    }
    sources.push({ url, label: rest.join(" ").trim().slice(0, 60) || DEFAULT_SOURCE_LABEL });
  }
  return { sources, errors };
}

const formatSources = (s: VisitorSource[]) =>
  s.map((x) => (x.label === DEFAULT_SOURCE_LABEL ? x.url : `${x.url} ${x.label}`)).join("\n");

const todayKst = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

export function VisitorInfoEditor({
  exhibition,
  initial,
}: {
  exhibition: { id: string; startDate: string; endDate: string };
  /** undefined = 0102 적용 전. */
  initial: ExhibitionVisitorInfo | null | undefined;
}) {
  const router = useRouter();
  const [hours, setHours] = useState(initial ? formatDayLines(initial.days) : "");
  const [admission, setAdmission] = useState(initial?.admission ?? "");
  const [reentry, setReentry] = useState(initial?.reentry ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [sourceText, setSourceText] = useState(initial ? formatSources(initial.sources) : "");
  const [checkedAt, setCheckedAt] = useState(initial?.checkedAt ?? todayKst());
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(() => {
    const days = parseDayLines(hours, exhibition.startDate);
    const src = parseSourceLines(sourceText);
    const candidate: ExhibitionVisitorInfo = {
      timezone: VISITOR_INFO_TIMEZONE,
      days: days.days,
      admission: admission.trim() || null,
      reentry: reentry.trim() || null,
      notes: notes.trim() || null,
      sources: src.sources,
      checkedAt: checkedAt || null,
    };
    const check = visitorInfoSchema.safeParse(candidate);
    const errors = [
      ...days.errors.map((e) => `${e.line}째 줄 "${e.text}": ${e.message}`),
      ...src.errors,
      ...(check.success ? [] : check.error.issues.map((i) => i.message)),
    ];
    const outside = days.days.filter((d) => d.date < exhibition.startDate || d.date > exhibition.endDate).map((d) => d.date);
    return { info: check.success ? normalizeVisitorInfo(check.data) : null, errors, outside };
  }, [hours, admission, reentry, notes, sourceText, checkedAt, exhibition.startDate, exhibition.endDate]);

  const pending = initial === undefined;
  const range = datesBetween(exhibition.startDate, exhibition.endDate);

  async function save(info: ExhibitionVisitorInfo | null) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api.put<{ changed: boolean }>(
        `/api/admin/exhibitions/${encodeURIComponent(exhibition.id)}/visitor-info`,
        { visitorInfo: info },
      );
      toast.success(r.changed ? (info ? "관람 안내를 저장했어요" : "관람 안내를 비웠어요") : "바뀐 게 없어요");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "저장 실패");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="space-y-3 p-4">
        {pending && (
          <p className="rounded-md bg-muted p-2 text-sm">{VISITOR_INFO_PENDING}이라 아직 저장할 수 없어요. 미리보기는 돼요.</p>
        )}
        <Field
          label="운영 시간"
          description='하루 한 줄. "12-17 10:00-18:00", 입장 마감이 있으면 "마감 17:30"을 붙이고, 며칠을 묶을 땐 "12-17~12-18", 쉬는 날은 "12-19 휴관". 모르는 날은 적지 않아요'
        >
          <Textarea
            rows={6}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            placeholder={"12-17~12-18 10:00-18:00\n12-19~12-20 10:00-19:00 마감 18:30"}
            className="font-mono"
          />
        </Field>
        <Field label="입장료" description="공식 안내에 있는 대로 짧게. 해요체로 적어요">
          <Textarea rows={2} value={admission} onChange={(e) => setAdmission(e.target.value)} placeholder="현장 15,000원이에요." />
        </Field>
        <Field label="다시 들어오기" description="공식 안내가 재입장을 말할 때만 해요체 한 줄로. 모르면 비워요(로미가 모른다고 답해요)">
          <Textarea
            rows={2}
            value={reentry}
            onChange={(e) => setReentry(e.target.value)}
            placeholder="기간 중에는 손목 띠를 보여 주면 다시 들어올 수 있어요."
          />
        </Field>
        <Field label="더 알릴 것(없으면 비워요)">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label="출처 주소" description="한 줄에 하나. 주소 뒤에 이름을 적을 수 있어요">
          <Textarea rows={2} value={sourceText} onChange={(e) => setSourceText(e.target.value)} placeholder="https://..." />
        </Field>
        <Field label="확인한 날">
          <Input type="date" value={checkedAt} onChange={(e) => setCheckedAt(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || pending || !parsed.info || parsed.errors.length > 0} onClick={() => save(parsed.info)}>
            {busy && <Loader2 className="size-4 animate-spin" />} 저장
          </Button>
          <Button variant="outline" disabled={busy || pending || initial === null} onClick={() => save(null)}>
            비우기
          </Button>
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="font-bold">미리보기</h2>
        {parsed.errors.length > 0 && (
          <ul className="space-y-1 text-sm text-destructive">
            {parsed.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {parsed.outside.length > 0 && (
          <p className="text-sm text-amber-700 dark:text-amber-400">행사 기간 밖 날짜가 있어요: {parsed.outside.join(", ")}</p>
        )}
        <table className="w-full text-sm">
          <tbody>
            {range.map((date) => {
              const d = dayOf(parsed.info, date);
              return (
                <tr key={date} className="border-b last:border-0">
                  <td className="py-1.5 pr-3 font-mono">{date}</td>
                  <td className="py-1.5">
                    {d ? describeDay(d).slice(11) : <span className="text-muted-foreground">모름(로미가 모른다고 답해요)</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <dl className="space-y-1 text-sm">
          <dt className="font-semibold">입장료</dt>
          <dd className="text-muted-foreground">{parsed.info?.admission ?? "비어 있음"}</dd>
          <dt className="font-semibold">다시 들어오기</dt>
          <dd className="text-muted-foreground">{parsed.info?.reentry ?? "모름(로미가 모른다고 답해요)"}</dd>
          <dt className="font-semibold">출처</dt>
          <dd className="break-all text-muted-foreground">
            {parsed.info?.sources.length ? parsed.info.sources.map((s) => `${s.label} ${s.url}`).join(", ") : "비어 있음"}
          </dd>
        </dl>
      </Card>
    </div>
  );
}
