"use client";

// 태그 검토 B안 "한 곳씩 넘기기"(2026-12-02 Ted). 기준은 시안 tag-review-mock.html의 B(renderB, onB, .B).
// 칩 한 번 = 맞음, 두 번 = 아님, 세 번 = 처음으로, ↺ = 다른 태그로 바꾸기. 누를 때마다 바로 저장한다.
// 아님도 지우지 않는다(brand_tag.verdict=wrong + tag_review_log). 사진 태그는 시안에 없어 이 화면에 그리지 않는다.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FACET_LABEL, tagLabel } from "@/lib/tags/review";
import type { BrandReviewMaterial } from "@/lib/tags/brand-context";
import type { BrandTag, BrandTagDetail, BrandTagWithTag, TagCandidate, TagReviewQueue, TagVerdictInput, TaxonomyTag } from "@/lib/types";

type Stats = Pick<TagReviewQueue, "remaining" | "reviewedToday" | "replacedToday">;

const useStats = create<{ stats: Stats | null; set: (s: Stats) => void }>((set) => ({
  stats: null,
  set: (stats) => set({ stats }),
}));

/** 머리 줄의 숫자. 화면이 저장할 때마다 다시 센 값으로 바뀐다. */
export function TagReviewStats({ initial }: { initial: Stats }) {
  const live = useStats((s) => s.stats);
  const s = live ?? initial;
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
      <span>
        남은 곳 <b className="text-foreground">{s.remaining}</b>
      </span>
      <span>
        오늘 본 태그 <b className="text-foreground">{s.reviewedToday}</b>
      </span>
      <span>
        바꾼 태그 <b className="text-foreground">{s.replacedToday}</b>
      </span>
    </p>
  );
}

type Loaded = { detail: BrandTagDetail; material: BrandReviewMaterial };
type ChipState = "" | "ok" | "no";

const chipState = (t: Pick<BrandTag, "verdict">): ChipState =>
  t.verdict === "correct" || t.verdict === "replaced" ? "ok" : t.verdict === "wrong" ? "no" : "";

/** 칩을 누르면 가는 다음 판단: 처음 → 맞음 → 아님 → 처음. 바꾼 칩은 맞음과 같다. */
const nextVerdict = (t: Pick<BrandTag, "verdict">): TagVerdictInput =>
  t.verdict === "pending"
    ? { verdict: "correct" }
    : t.verdict === "correct" || t.verdict === "replaced"
      ? { verdict: "wrong" }
      : { verdict: "pending" };

const shownTag = (t: BrandTagWithTag) => (t.verdict === "replaced" && t.replacementTag ? t.replacementTag : t.tag);
const nameOf = (t: BrandTagWithTag) => {
  const tag = shownTag(t);
  return tag ? tagLabel(tag) : t.tagId;
};

/** 공식 소개 안의 근거 구절 자리(겹치지 않게 첫 자리만). */
function quoteRanges(intro: string, quotes: string[]): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  for (const q of [...new Set(quotes)].sort((a, b) => b.length - a.length)) {
    const start = intro.indexOf(q);
    if (start < 0) continue;
    const end = start + q.length;
    if (out.some((r) => start < r.end && end > r.start)) continue;
    out.push({ start, end, text: q });
  }
  return out.sort((a, b) => a.start - b.start);
}

export function TagReviewB({ exhibitionId, initialQueue }: { exhibitionId: string; initialQueue: TagReviewQueue }) {
  const setStats = useStats((s) => s.set);
  // 큐 순서는 처음 불러온 그대로 둔다 — 보는 중에 순서가 바뀌면 "다음 곳"이 엉뚱한 데로 간다.
  const [items, setItems] = useState(initialQueue.items);
  const [cur, setCur] = useState(0);
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const [curTag, setCurTag] = useState(0);
  const [searching, setSearching] = useState<number | null>(null);
  /** 태그 더하기 검색 칸이 열렸나. 바꾸기 칸(searching)과 동시에 열지 않는다. */
  const [adding, setAdding] = useState(false);
  /** 처리 중인 후보 id(두 번 누름 막기). */
  const [resolving, setResolving] = useState<string | null>(null);

  const item = items[cur];
  const data = item ? loaded[item.exhibitorId] : undefined;

  useEffect(() => {
    setStats({ remaining: initialQueue.remaining, reviewedToday: initialQueue.reviewedToday, replacedToday: initialQueue.replacedToday });
  }, [initialQueue, setStats]);

  useEffect(() => {
    if (!item || loaded[item.exhibitorId]) return;
    let gone = false;
    api
      .get<Loaded>(`/api/admin/tags/brands/${encodeURIComponent(item.exhibitorId)}?exhibitionId=${encodeURIComponent(exhibitionId)}`)
      .then((d) => {
        if (!gone) setLoaded((m) => ({ ...m, [item.exhibitorId]: d }));
      })
      .catch((e) => toast.error(e instanceof ApiClientError ? e.error.message : "브랜드를 불러오지 못했어요"));
    return () => {
      gone = true;
    };
  }, [item, loaded, exhibitionId]);

  /** 숫자(남은 곳, 오늘 본 태그, 바꾼 태그)와 곳마다 다 봤는지를 서버에서 다시 센다. 순서는 그대로. */
  const refreshCounts = useCallback(async () => {
    try {
      const { queue } = await api.get<{ queue: TagReviewQueue }>(`/api/admin/tags/review?exhibitionId=${encodeURIComponent(exhibitionId)}`);
      setStats({ remaining: queue.remaining, reviewedToday: queue.reviewedToday, replacedToday: queue.replacedToday });
      const byId = new Map(queue.items.map((i) => [i.exhibitorId, i]));
      setItems((list) => list.map((i) => byId.get(i.exhibitorId) ?? i));
    } catch {
      // 숫자만 못 고친 것이다. 저장은 이미 됐다.
    }
  }, [exhibitionId, setStats]);

  // 확신 낮은 칩이 먼저(시안과 같다). 사람이 고른 칩은 확신이 없어 맨 뒤.
  const tags = useMemo(
    () => [...(data?.detail.brandTags ?? [])].sort((a, b) => (a.confidence ?? 2) - (b.confidence ?? 2) || a.createdAt.localeCompare(b.createdAt)),
    [data],
  );
  const selected = tags[curTag];
  const candidates = (data?.detail.candidates ?? []).filter((c) => c.status === "pending");

  // 같은 칩을 빠르게 여러 번 눌러도 순서대로 저장한다(마지막 누름이 남는다). 화면은 누르는 즉시 바뀐다.
  const chains = useRef(new Map<string, Promise<unknown>>());

  const patchLocal = (exhibitorId: string, id: string, patch: Partial<BrandTagWithTag>, replacement?: FoundTag) =>
    setLoaded((m) => {
      const d = m[exhibitorId];
      if (!d) return m;
      const brandTags = d.detail.brandTags.map((x) => (x.id === id ? { ...x, ...patch } : x));
      const paths = replacement ? { ...d.detail.paths, [replacement.id]: replacement.path } : d.detail.paths;
      return { ...m, [exhibitorId]: { ...d, detail: { ...d.detail, brandTags, paths } } };
    });

  const save = (t: BrandTagWithTag, input: TagVerdictInput, replacement?: FoundTag) => {
    if (!item) return;
    const exhibitorId = item.exhibitorId;
    const optimistic: Partial<BrandTagWithTag> =
      input.verdict === "replace"
        ? { verdict: "replaced", replacementTagId: input.tagId, replacementTag: replacement ?? null }
        : { verdict: input.verdict, replacementTagId: null, replacementTag: null };
    patchLocal(exhibitorId, t.id, optimistic, replacement);
    const prev = chains.current.get(t.id) ?? Promise.resolve();
    const next = prev.then(async () => {
      try {
        const { tag } = await api.post<{ tag: BrandTag }>(`/api/admin/tags/brand-tags/${encodeURIComponent(t.id)}`, input);
        patchLocal(exhibitorId, t.id, { reviewedAt: tag.reviewedAt, reviewedBy: tag.reviewedBy, updatedAt: tag.updatedAt });
        void refreshCounts();
      } catch (e) {
        toast.error(e instanceof ApiClientError ? e.error.message : "저장하지 못했어요");
        // 화면과 저장된 값이 어긋났을 수 있어 이 브랜드를 다시 읽는다.
        setLoaded((m) => {
          const rest = { ...m };
          delete rest[exhibitorId];
          return rest;
        });
      }
    });
    chains.current.set(t.id, next);
  };

  const go = (step: number) => {
    if (!items.length) return;
    setCur((c) => (c + step + items.length) % items.length);
    setCurTag(0);
    setSearching(null);
    setAdding(false);
  };

  /** 브랜드(출전사)에 태그를 직접 더한다. 같은 태그 줄이 있으면 서버가 그 줄을 맞음으로 바꾼다. */
  const addTag = async (picked: FoundTag) => {
    if (!item) return;
    const exhibitorId = item.exhibitorId;
    try {
      const { tag } = await api.post<{ tag: BrandTag }>(`/api/admin/tags/brands/${encodeURIComponent(exhibitorId)}`, { tagId: picked.id });
      setLoaded((m) => {
        const d = m[exhibitorId];
        if (!d) return m;
        const rest = d.detail.brandTags.filter((x) => x.id !== tag.id);
        const prev = d.detail.brandTags.find((x) => x.id === tag.id);
        const row: BrandTagWithTag = { ...tag, tag: prev?.tag ?? picked, replacementTag: prev?.replacementTag ?? null };
        const paths = { ...d.detail.paths, [picked.id]: picked.path };
        return { ...m, [exhibitorId]: { ...d, detail: { ...d.detail, brandTags: [...rest, row], paths } } };
      });
      toast.success(`${tagLabel(picked)} 태그를 더했어요`);
      void refreshCounts();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "태그를 더하지 못했어요");
    }
  };

  /** 후보 승인(태그 데이터베이스에 더할 말로 남김)과 반려. 처리 전 후보만 바뀐다(이미 처리됐으면 서버가 409). */
  const resolveCandidate = async (c: TagCandidate, action: "accept" | "reject") => {
    if (!item || resolving) return;
    const exhibitorId = item.exhibitorId;
    setResolving(c.id);
    try {
      const { candidate } = await api.post<{ candidate: TagCandidate }>(`/api/admin/tags/candidates/${encodeURIComponent(c.id)}`, { action });
      setLoaded((m) => {
        const d = m[exhibitorId];
        if (!d) return m;
        const candidates = d.detail.candidates.map((x) => (x.id === candidate.id ? candidate : x));
        return { ...m, [exhibitorId]: { ...d, detail: { ...d.detail, candidates } } };
      });
      void refreshCounts();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "후보를 처리하지 못했어요");
      // 다른 사람이 먼저 처리했을 수 있어 이 브랜드를 다시 읽는다.
      setLoaded((m) => {
        const rest = { ...m };
        delete rest[exhibitorId];
        return rest;
      });
    } finally {
      setResolving(null);
    }
  };

  if (!items.length) {
    return <p className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">이 박람회엔 검토할 태그가 없어요.</p>;
  }

  const total = items.length;
  const done = items.filter((i) => i.done).length;
  const left = tags.filter((t) => t.verdict === "pending").length;
  const hlQuotes = new Set(selected?.evidence.flatMap((e) => (e.kind === "quote" ? [e.text] : [])) ?? []);
  const hlPhotos = new Set(selected?.evidence.flatMap((e) => (e.kind === "photo" ? [e.assetId] : [])) ?? []);
  const photos = data?.material.photos ?? [];
  const unpermitted = new Set(data?.material.unpermitted ?? []);
  const intro = data?.material.intro ?? null;
  const name = data?.detail.participation?.displayName ?? item.name;

  const evidenceText = (t: BrandTagWithTag) =>
    t.evidence
      .map((e) => {
        if (e.kind === "quote") return `근거: 소개 "${e.text}"`;
        // 글과 사진에서 못 찾아 주최 측 분류로만 붙인 태그(확신 0.5 이하라 늘 검토 큐에 온다).
        if (e.kind === "organizer_category") return `주최 측 분류: ${e.value}`;
        const n = photos.indexOf(e.assetId);
        return n >= 0 ? `근거: 사진 ${n + 1}` : "근거: 지금 목록에 없는 사진";
      })
      .join(", ") || "근거 없음(사람이 고른 태그)";

  return (
    <section className="mx-auto grid w-full max-w-3xl content-start gap-3.5 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex justify-between gap-2 text-[13px] text-muted-foreground">
        <span>
          {cur + 1} / {total}번째 곳
        </span>
        <span>다 본 곳 {done}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
        <i className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${(done / total) * 100}%` }} />
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <b className="flex flex-wrap items-baseline gap-2 text-xl">
          {name}
          {data?.detail.participation?.boothCodes.map((code) => (
            <span key={code} className="rounded-full bg-secondary px-2 py-0.5 text-xs font-normal text-muted-foreground">
              {code}
            </span>
          ))}
        </b>
        {candidates.length > 0 && (
          <span className="rounded-full bg-warning/20 px-2 py-0.5 text-xs font-semibold text-warning">후보 {candidates.length}</span>
        )}
      </div>

      {!data ? (
        <p className="text-sm text-muted-foreground">불러오는 중이에요</p>
      ) : (
        <>
          {photos.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {photos.map((src, i) => (
                <div
                  key={src}
                  className={cn(
                    "relative aspect-[3/4] overflow-hidden rounded-lg bg-secondary outline outline-[3px] -outline-offset-[3px] outline-transparent transition-[outline-color]",
                    hlPhotos.has(src) && "outline-primary",
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- 사진 주소를 그대로 보여 준다(최적화 대상 아님). */}
                  <img src={src} alt={`${name} 사진 ${i + 1}`} className="size-full object-cover" />
                  <span className="absolute left-1.5 top-1.5 rounded bg-background/85 px-1.5 font-mono text-[11px] text-foreground">사진 {i + 1}</span>
                  {/* 허락 전 사진은 태깅과 검토에만 쓴다. 밖에 내보내는 글에는 못 쓴다는 표시. */}
                  {unpermitted.has(src) && (
                    <span className="absolute bottom-1.5 left-1.5 rounded bg-background/85 px-1.5 text-[11px] font-semibold text-warning">참고(허락 전)</span>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="rounded-lg bg-secondary px-3 py-2.5 text-sm">
            <span className="mb-1 block text-xs text-muted-foreground">공식 소개(브랜드 원문)</span>
            {intro ? <IntroText intro={intro} quotes={tags.flatMap((t) => t.evidence.flatMap((e) => (e.kind === "quote" ? [e.text] : [])))} hl={hlQuotes} /> : "공식 소개가 없어요"}
          </div>

          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>칩 한 번 = 맞음</span>
            <span>두 번 = 아님</span>
            <span>세 번 = 처음으로</span>
            <span>↺ = 바꾸기</span>
          </div>

          <div className="flex flex-wrap gap-2">
            {tags.map((t, i) => {
              const s = chipState(t);
              return (
                <span key={t.id} className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    data-s={s}
                    onClick={() => {
                      setCurTag(i);
                      save(t, nextVerdict(t));
                    }}
                    aria-label={`${nameOf(t)} ${s === "ok" ? "맞음" : s === "no" ? "아님" : "아직"}`}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-border bg-card px-3 py-1.5 text-sm text-foreground",
                      s === "ok" && "border-solid border-success bg-success/10 text-success",
                      s === "no" && "border-solid border-destructive bg-destructive/10 text-destructive line-through",
                      i === curTag && "ring-[3px] ring-primary/20",
                    )}
                  >
                    {nameOf(t)}
                    {t.confidence != null && <span className="font-mono text-xs opacity-80">{t.confidence.toFixed(2)}</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCurTag(i);
                      setSearching(i);
                      setAdding(false);
                    }}
                    aria-label={`${nameOf(t)} 바꾸기`}
                    className="cursor-pointer rounded-full border border-border bg-card px-2 py-1 text-[13px] text-foreground hover:bg-secondary/60"
                  >
                    ↺
                  </button>
                </span>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setSearching(null);
                setAdding((v) => !v);
              }}
              aria-expanded={adding}
              className="cursor-pointer rounded-full border border-border bg-card px-3 py-1.5 text-sm text-foreground hover:bg-secondary/60"
            >
              + 태그 더하기
            </button>
          </div>

          {adding && (
            <TagSearch
              placeholder="더할 태그를 태그 데이터베이스에서 찾기"
              label="더할 태그 찾기"
              onClose={() => setAdding(false)}
              onPick={(picked) => {
                setAdding(false);
                void addTag(picked);
              }}
            />
          )}

          {searching !== null && tags[searching] && (
            <TagSearch
              onClose={() => setSearching(null)}
              onPick={(picked) => {
                const t = tags[searching];
                setSearching(null);
                if (picked.id === t.tagId) save(t, { verdict: "correct" });
                else save(t, { verdict: "replace", tagId: picked.id }, picked);
              }}
            />
          )}

          {selected && (
            <p className="text-[13px] text-muted-foreground">
              {nameOf(selected)}, {FACET_LABEL[shownTag(selected)?.facet ?? "what"]}
              {(() => {
                // 조상 이름이 갈래 이름과 같으면(예: 스타일 > 빈티지) 한 번만 쓴다.
                const tag = shownTag(selected);
                const parents = (tag ? data.detail.paths[tag.id] : undefined)?.slice(0, -1) ?? [];
                const facet = FACET_LABEL[tag?.facet ?? "what"];
                const line = parents.join(" > ");
                return line && line !== facet ? `, ${line}` : "";
              })()}
              , {evidenceText(selected)}
              {selected.verdict === "replaced" && (
                <span className="text-primary">, {selected.tag ? tagLabel(selected.tag) : selected.tagId}에서 바꿈</span>
              )}
            </p>
          )}

          {candidates.map((c) => (
            <div key={c.id} className="grid gap-1 rounded-lg border border-dashed border-warning px-2.5 py-2 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-warning">데이터베이스에 없는 후보</b>
                <span className="flex gap-1.5">
                  <Button size="sm" variant="outline" disabled={resolving === c.id} onClick={() => void resolveCandidate(c, "reject")}>
                    반려
                  </Button>
                  <Button size="sm" disabled={resolving === c.id} onClick={() => void resolveCandidate(c, "accept")}>
                    승인
                  </Button>
                </span>
              </div>
              <span>
                {c.label}
                {c.evidence.length > 0 &&
                  `, ${c.evidence
                    .map((e) =>
                      e.kind === "quote" ? `소개 "${e.text}"` : e.kind === "photo" ? `사진 ${photos.indexOf(e.assetId) + 1 || "?"}` : `주최 측 분류: ${e.value}`,
                    )
                    .join(", ")}`}
              </span>
              <span className="text-xs text-muted-foreground">승인하면 태그 데이터베이스에 더할 말로 남아요. 브랜드에 바로 붙지는 않아요.</span>
            </div>
          ))}
        </>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Button variant="outline" size="sm" onClick={() => go(-1)}>
          이전 곳
        </Button>
        <span className="text-[13px] text-muted-foreground">{data ? (left ? `안 본 칩 ${left}개` : "다 봤어요") : ""}</span>
        <Button size="sm" onClick={() => go(1)}>
          다음 곳
        </Button>
      </div>
    </section>
  );
}

function IntroText({ intro, quotes, hl }: { intro: string; quotes: string[]; hl: Set<string> }) {
  const ranges = quoteRanges(intro, quotes);
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start > at) parts.push(intro.slice(at, r.start));
    parts.push(
      <mark key={r.start} className={cn("rounded-sm bg-transparent text-inherit transition-colors", hl.has(r.text) && "bg-warning/30")}>
        {intro.slice(r.start, r.end)}
      </mark>,
    );
    at = r.end;
  }
  if (at < intro.length) parts.push(intro.slice(at));
  return <span className="whitespace-pre-line">{parts}</span>;
}

type FoundTag = TaxonomyTag & { path: string[] };

/** 태그 데이터베이스 검색 칸 하나. Esc로 닫는다. */
function TagSearch({
  onPick,
  onClose,
  placeholder = "태그 데이터베이스에서 찾기",
  label = "바꿀 태그 찾기",
}: {
  onPick: (t: FoundTag) => void;
  onClose: () => void;
  placeholder?: string;
  label?: string;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<FoundTag[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    const word = q.trim();
    if (!word) return;
    let gone = false;
    const timer = setTimeout(() => {
      api
        .get<{ tags: FoundTag[] }>(`/api/admin/tags/taxonomy?limit=8&q=${encodeURIComponent(word)}`)
        .then((d) => {
          if (!gone) setHits(d.tags);
        })
        .catch(() => {
          if (!gone) setHits([]);
        });
    }, 150);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [q]);

  return (
    <div className="relative">
      <input
        ref={input}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
        placeholder={placeholder}
        aria-label={label}
        className="w-full rounded-lg border border-primary bg-card px-2.5 py-1.5 text-[13px] text-foreground"
      />
      {q.trim() !== "" && hits.length > 0 && (
        <ul className="absolute inset-x-0 z-10 mt-1 max-h-52 overflow-auto rounded-lg border border-border bg-card p-1 shadow-lg">
          {hits.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onPick(t)}
                className="flex w-full cursor-pointer justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-foreground hover:bg-secondary"
              >
                <span>{tagLabel(t)}</span>
                <span className="text-xs text-muted-foreground">{t.path.slice(0, -1).join(" > ") || FACET_LABEL[t.facet ?? "what"]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
