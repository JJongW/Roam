"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Plus, Pencil, Loader2, MapPin, Clock } from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { exhibitionInputSchema } from "@/lib/schemas";
import { shakeElement } from "@/lib/dom/shake";
import { checkExhibitionSlug, suggestExhibitionSlug } from "@/lib/exhibition/slug";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import {
  fieldErrorsOf,
  zodFieldErrors,
  type FieldErrors,
} from "@/lib/api/field-errors";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import type { Exhibition, ExhibitionPublishState } from "@/lib/types";
import {
  PUBLISH_ACTION,
  PUBLISH_GATE_PENDING,
  PUBLISHED_LABEL,
  UNPUBLISH_ACTION,
  UNPUBLISHED_LABEL,
} from "@/lib/exhibition/publish";

type Draft = Partial<Exhibition>;

/** 숫자 칸 표시값. 지운 칸(NaN)은 빈 칸으로 보이고, 저장 때 스키마(100~10000)가 막는다. */
function mapSizeValue(n: number | undefined): string {
  return n === undefined || Number.isNaN(n) ? "" : String(n);
}

/** 행사별 서비스 노출(0101). "pending" = 0101 적용 전, "error" = 읽기 실패. */
export interface PublishProps {
  states: Record<string, ExhibitionPublishState> | "pending" | "error";
  canPublish: boolean;
}

export function ExhibitionManager({
  exhibitions,
  publish,
}: {
  exhibitions: Exhibition[];
  publish: PublishProps;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Exhibition | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // 새 행사의 주소는 이름, 장소, 날짜에서 제안해 칸에 채워 두고, 사람이 고치면 그 뒤로는 따라가지 않는다.
  const [slugTouched, setSlugTouched] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);

  function startCreate() {
    setEditing(null);
    setDraft({ mapWidth: 1000, mapHeight: 700, startDate: "", endDate: "", slug: "" });
    setSlugTouched(false);
    setFieldErrors({});
    setOpen(true);
  }
  function startEdit(ex: Exhibition) {
    setEditing(ex);
    setDraft({ ...ex });
    setSlugTouched(true);
    setFieldErrors({});
    setOpen(true);
  }

  /** 이름, 장소, 시작일이 바뀌면 사람이 주소를 고치기 전까지 제안을 다시 채운다. */
  function update(patch: Draft) {
    const next = { ...draft, ...patch };
    if (!editing && !slugTouched) next.slug = suggestExhibitionSlug(next);
    setDraft(next);
  }

  async function submit() {
    // 재진입 가드 — disabled는 리렌더 뒤에야 걸린다. 빠른 두 번 탭이 같은 요청을
    // 두 번 보내면 서버에서 409가 나거나(중복) 같은 글이 두 번 올라간다.
    if (busy) return;
    // 주소를 조용히 지어내지 않는다 — 비었거나 겹치면 칸 아래에 이유를 띄우고 멈춘다.
    const slug = (draft.slug ?? "").trim();
    const slugError = checkExhibitionSlug(slug, exhibitions, editing?.id);
    const cover = (draft.coverImageUrl ?? "").trim();
    const payload = {
      slug,
      name: draft.name ?? "",
      venue: draft.venue ?? "",
      description: draft.description ?? "",
      startDate: draft.startDate ?? "",
      endDate: draft.endDate ?? "",
      mapWidth: Number(draft.mapWidth ?? 1000),
      mapHeight: Number(draft.mapHeight ?? 700),
      tips: draft.tips ?? {},
      // 빈 칸은 보내지 않는다 — 실수로 지운 채 저장해도 운영 행의 표지가 사라지지 않게.
      ...(cover ? { coverImageUrl: cover } : {}),
    };
    const parsed = exhibitionInputSchema.safeParse(payload);
    if (!parsed.success || slugError) {
      // 어느 칸이 틀렸는지 칸마다 붙인다 — 예전엔 첫 오류 하나만 토스트로 떠서
      // 두 칸이 틀렸으면 두 번 저장을 눌러야 알 수 있었다.
      setFieldErrors({
        ...(parsed.success ? {} : zodFieldErrors(parsed.error)),
        ...(slugError ? { slug: slugError } : {}),
      });
      shakeElement(sheetRef.current);
      return;
    }
    setFieldErrors({});
    setBusy(true);
    try {
      if (editing)
        await api.patch(`/api/exhibitions/${editing.id}`, parsed.data);
      else await api.post("/api/exhibitions", parsed.data);
      toast.success(editing ? "행사를 수정했어요" : "행사를 추가했어요");
      setOpen(false);
      router.refresh();
    } catch (e) {
      const fromServer = fieldErrorsOf(e);
      if (Object.keys(fromServer).length) setFieldErrors(fromServer);
      else
        toast.error(e instanceof ApiClientError ? e.error.message : "저장 실패");
      shakeElement(sheetRef.current);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {exhibitions.length}개 행사
        </p>
        <Button size="sm" onClick={startCreate}>
          <Plus className="size-4" /> 새 행사
        </Button>
      </div>

      <PublishNotice publish={publish} exhibitions={exhibitions} />

      <div className="space-y-2">
        {exhibitions.map((ex) => (
          <Card key={ex.id} className="flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{ex.name}</p>
              <p className="flex items-center gap-1 truncate text-sm text-muted-foreground">
                <MapPin className="size-3.5" /> {ex.venue}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {ex.startDate && format(new Date(ex.startDate), "yyyy.M.d")} –{" "}
                {ex.endDate && format(new Date(ex.endDate), "M.d")}
              </p>
            </div>
            <PublishControl exhibition={ex} publish={publish} />
            {/* 관람 안내(운영 시간, 0102). 비어 있으면 로미가 모른다고 답한다. */}
            <Button asChild variant="outline" size="sm">
              <Link href={`/admin/exhibitions/${encodeURIComponent(ex.id)}/visitor-info`}>
                <Clock className="size-4" />
                {ex.visitorInfo === null ? "운영 시간 비어 있음" : "운영 시간"}
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="수정"
              onClick={() => startEdit(ex)}
            >
              <Pencil className="size-4" />
            </Button>
          </Card>
        ))}
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          ref={sheetRef}
          side="bottom"
          className="max-h-[90dvh] overflow-y-auto"
        >
          <SheetHeader>
            <SheetTitle>{editing ? "행사 수정" : "새 행사"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-3 px-5 py-3">
            <Field label="이름" error={fieldErrors.name}>
              <Input
                value={draft.name ?? ""}
                onChange={(e) => update({ name: e.target.value })}
              />
            </Field>
            <Field label="장소" error={fieldErrors.venue}>
              <Input
                value={draft.venue ?? ""}
                onChange={(e) => update({ venue: e.target.value })}
              />
            </Field>
            <Field
              label="주소 이름"
              error={fieldErrors.slug}
              description={
                editing
                  ? "만든 뒤에는 바꾸지 않아요. 도면과 인입 파일이 이 주소를 써요"
                  : "이름, 장소, 시작일로 채워 둬요. 영문 소문자, 숫자, 하이픈으로 고칠 수 있어요"
              }
            >
              <Input
                value={draft.slug ?? ""}
                readOnly={!!editing}
                placeholder="seoul-design-festival-2026"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(e) => {
                  setSlugTouched(true);
                  setDraft({ ...draft, slug: e.target.value.toLowerCase() });
                }}
              />
            </Field>
            <Field label="설명" error={fieldErrors.description}>
              <Textarea
                value={draft.description ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, description: e.target.value })
                }
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="시작일" error={fieldErrors.startDate}>
                <Input
                  type="date"
                  value={draft.startDate ?? ""}
                  onChange={(e) => update({ startDate: e.target.value })}
                />
              </Field>
              <Field label="종료일" error={fieldErrors.endDate}>
                <Input
                  type="date"
                  value={draft.endDate ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, endDate: e.target.value })
                  }
                />
              </Field>
            </div>
            {/* 표지 사진(홈 행사 줄, 하트 브랜드 묶음). 배포본 안의 파일은 `/` 경로, 바깥 사진은 https 주소.
                빈 칸은 저장 요청에서 빼서 운영 행의 표지를 지우지 않는다(12-17). */}
            <Field
              label="표지 사진 주소"
              error={fieldErrors.coverImageUrl}
              description="/로 시작하는 경로나 https 주소. 비우면 지금 값을 그대로 둬요"
            >
              <Input
                value={draft.coverImageUrl ?? ""}
                placeholder="/hometabledeco-2026-cover.webp"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(e) =>
                  setDraft({ ...draft, coverImageUrl: e.target.value })
                }
              />
              {(draft.coverImageUrl ?? "").trim() && (
                // eslint-disable-next-line @next/next/no-img-element -- 표지는 외부 주소가 제각각이라 next/image 도메인 목록에 다 넣을 수 없다
                <img
                  src={(draft.coverImageUrl ?? "").trim()}
                  alt="표지 사진 미리보기"
                  className="mt-2 aspect-video w-40 rounded-md border border-border bg-secondary object-cover"
                />
              )}
            </Field>
            {/* 지도 크기(도면 단위). 도면 파일을 바꿔 크기가 달라졌을 때 머지와 배포 없이 여기서 맞춘다(12-16).
                빈 칸은 기본값으로 조용히 바꾸지 않고 칸 아래 오류로 보인다. */}
            <div className="grid grid-cols-2 gap-3">
              <Field label="지도 가로" error={fieldErrors.mapWidth} description="도면 단위, 100~10000">
                <Input
                  type="number"
                  inputMode="numeric"
                  min={100}
                  max={10000}
                  value={mapSizeValue(draft.mapWidth)}
                  onChange={(e) =>
                    setDraft({ ...draft, mapWidth: Number(e.target.value) })
                  }
                />
              </Field>
              <Field label="지도 세로" error={fieldErrors.mapHeight} description="도면 단위, 100~10000">
                <Input
                  type="number"
                  inputMode="numeric"
                  min={100}
                  max={10000}
                  value={mapSizeValue(draft.mapHeight)}
                  onChange={(e) =>
                    setDraft({ ...draft, mapHeight: Number(e.target.value) })
                  }
                />
              </Field>
            </div>
          </div>
          <SheetFooter>
            <Button onClick={submit} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} 저장
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** 맨 위 한 줄: 0101 적용 전이거나 읽기 실패면 그 사실을, 아니면 안 보이는 행사가 몇 곳인지. */
function PublishNotice({ publish, exhibitions }: { publish: PublishProps; exhibitions: Exhibition[] }) {
  if (publish.states === "pending")
    return (
      <p className="rounded-xl bg-muted px-4 py-3 text-sm">
        {PUBLISH_GATE_PENDING}이에요. 지금은 모든 행사가 예전처럼 서비스에 보여요. 0101을 적용하면 여기서 올리고 내릴 수 있어요.
      </p>
    );
  if (publish.states === "error")
    return <p className="rounded-xl bg-muted px-4 py-3 text-sm">서비스 노출 상태를 읽지 못했어요. 잠시 뒤 새로고침해 주세요.</p>;
  const states = publish.states;
  const hidden = exhibitions.filter((e) => states[e.id] && states[e.id].publishedAt === null).length;
  return (
    <p className="rounded-xl bg-muted px-4 py-3 text-sm">
      {hidden > 0 ? `${UNPUBLISHED_LABEL} 행사가 ${hidden}곳 있어요. 올릴지 정해 주세요.` : "모든 행사가 서비스에 보여요."}
      {!publish.canPublish && " 올리고 내리기는 승인자만 할 수 있어요."}
    </p>
  );
}

/** 행사 한 줄의 노출 상태와 버튼. 누르면 window.confirm 없이 이 줄 안에서 한 번 더 확인한다. */
function PublishControl({ exhibition, publish }: { exhibition: Exhibition; publish: PublishProps }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (publish.states === "pending" || publish.states === "error")
    return <span className="text-xs text-muted-foreground">{publish.states === "pending" ? PUBLISH_GATE_PENDING : "상태 모름"}</span>;
  const state = publish.states[exhibition.id];
  if (!state) return null;
  const published = state.publishedAt !== null;
  const next = !published;

  async function apply() {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/api/admin/exhibitions/${encodeURIComponent(exhibition.id)}/publish`, { published: next });
      toast.success(next ? "서비스에 올렸어요" : "서비스에서 내렸어요");
      setConfirming(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "바꾸지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <span
        className={
          published
            ? "rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary"
            : "rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground"
        }
      >
        {published ? PUBLISHED_LABEL : UNPUBLISHED_LABEL}
      </span>
      {publish.canPublish && !confirming && (
        <Button size="sm" variant={published ? "outline" : "default"} onClick={() => setConfirming(true)}>
          {published ? UNPUBLISH_ACTION : PUBLISH_ACTION}
        </Button>
      )}
      {publish.canPublish && confirming && (
        <div className="flex w-full flex-wrap items-center gap-2 rounded-xl bg-muted px-3 py-2">
          <p className="min-w-0 flex-1 text-sm">
            {next
              ? "올리면 방문객 목록과 앱, 웹에 바로 보여요. 올릴까요?"
              : "내리면 방문객 목록과 앱, 웹에서 바로 사라져요. 내릴까요?"}
          </p>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
            취소
          </Button>
          <Button size="sm" variant={next ? "default" : "destructive"} onClick={apply} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} {next ? "올리기" : "내리기"}
          </Button>
        </div>
      )}
    </div>
  );
}
