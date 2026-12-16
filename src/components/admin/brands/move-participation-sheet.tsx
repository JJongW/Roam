"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export interface MoveSheetTarget {
  participantId: string;
  /** 지금 브랜드 이름. */
  brand: string;
  exhibitionName: string;
}

interface Info {
  participant: { id: string; displayName: string; exhibitionId: string };
  from: { exhibitorId: string; name: string };
  booths: { id: string; code: string | null; name: string; instagramUrl: string | null; websiteUrl: string | null }[];
  brands: {
    exhibitorId: string;
    name: string;
    instagramUrl: string | null;
    appearances: number;
    sameFair: { participantId: string; displayName: string; booths: number } | null;
  }[];
}

type Picked = { kind: "existing"; exhibitorId: string; name: string } | { kind: "new" };

const url = (participantId: string, q = "") =>
  `/api/admin/brands/move?participantId=${encodeURIComponent(participantId)}&q=${encodeURIComponent(q)}`;

/**
 * 참가를 다른 브랜드로 옮기기(lib/exhibitor/move.ts). 대상 고르기 → 미리보기 → 옮기기.
 * 미리보기 문장을 본 뒤에만 옮기기 버튼이 켜진다. 고른 걸 바꾸면 미리보기를 다시 봐야 한다.
 */
export function MoveParticipationSheet({ target, onClose }: { target: MoveSheetTarget | null; onClose: () => void }) {
  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto">
        {/* 참가마다 새로 그린다(key) — 앞에 고른 브랜드와 미리보기가 다음 참가에 남지 않게. */}
        {target && <MoveForm key={target.participantId} target={target} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function MoveForm({ target, onClose }: { target: MoveSheetTarget; onClose: () => void }) {
  const router = useRouter();
  const [info, setInfo] = useState<Info | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; brands: Info["brands"] }>({ q: "", brands: [] });
  const [picked, setPickedRaw] = useState<Picked | null>(null);
  const [newBrand, setNewBrandRaw] = useState({ name: "", instagramUrl: "", websiteUrl: "" });
  const [boothIds, setBoothIdsRaw] = useState<Set<string>>(new Set());
  const [lines, setLines] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  // 고른 것이 바뀌면 미리보기를 다시 봐야 한다.
  const setPicked = (v: Picked) => (setPickedRaw(v), setLines(null));
  const setNewBrand = (f: (s: typeof newBrand) => typeof newBrand) => (setNewBrandRaw(f), setLines(null));
  const setBoothIds = (f: (s: Set<string>) => Set<string>) => (setBoothIdsRaw(f), setLines(null));

  useEffect(() => {
    let live = true;
    api
      .get<Info>(url(target.participantId))
      .then((r) => {
        if (!live) return;
        setInfo(r);
        setBoothIdsRaw(new Set(r.booths.map((b) => b.id)));
        const b = r.booths[0];
        setNewBrandRaw({ name: b?.name ?? r.participant.displayName, instagramUrl: b?.instagramUrl ?? "", websiteUrl: b?.websiteUrl ?? "" });
      })
      .catch((e) => toast.error(e instanceof ApiClientError ? e.error.message : "참가를 읽지 못했어요"));
    return () => {
      live = false;
    };
  }, [target.participantId]);

  const query = q.trim();
  useEffect(() => {
    if (!query) return;
    let live = true;
    const t = setTimeout(() => {
      api
        .get<Info>(url(target.participantId, query))
        .then((r) => live && setFound({ q: query, brands: r.brands }))
        .catch(() => live && setFound({ q: query, brands: [] }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, target.participantId]);
  const brands = query && found.q === query ? found.brands : [];

  const all = info ? info.booths.length > 0 && boothIds.size === info.booths.length : true;
  const body = (apply: boolean) =>
    picked
      ? {
          participantId: target.participantId,
          target: picked.kind === "existing" ? { exhibitorId: picked.exhibitorId } : { newBrand },
          ...(all ? {} : { boothIds: [...boothIds] }),
          apply,
        }
      : null;

  async function run(apply: boolean) {
    const b = body(apply);
    if (!b) return;
    setBusy(apply ? "apply" : "preview");
    try {
      const r = await api.post<{ lines: string[]; applied: { exhibitorId: string } | null }>("/api/admin/brands/move", b);
      if (!apply) {
        setLines(r.lines);
        return;
      }
      toast.success("옮겼어요");
      onClose();
      if (r.applied) router.push(`/admin/brands/${encodeURIComponent(r.applied.exhibitorId)}`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : apply ? "옮기지 못했어요" : "미리 보지 못했어요");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle>다른 브랜드로 옮기기</SheetTitle>
        <SheetDescription>
          {`${target.exhibitionName}의 "${info?.participant.displayName ?? ""}" 참가, 지금 브랜드 ${target.brand}`}
        </SheetDescription>
      </SheetHeader>
      {!info ? (
        <div className="flex justify-center p-6">
          <Loader2 className="animate-spin" />
        </div>
      ) : (
        <div className="space-y-4 px-4 pb-6">
          {info.booths.length > 1 && (
            <div className="space-y-1">
              <p className="text-sm font-semibold">옮길 부스</p>
              <p className="text-xs text-muted-foreground">일부만 고르면 고른 부스만 옮기고 나머지는 지금 브랜드에 남아요.</p>
              {info.booths.map((b) => (
                <label key={b.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={boothIds.has(b.id)}
                    onChange={() =>
                      setBoothIds((s) => {
                        const n = new Set(s);
                        if (n.has(b.id)) n.delete(b.id);
                        else n.add(b.id);
                        return n;
                      })
                    }
                  />
                  {b.code ? `${b.code} ` : ""}
                  {b.name}
                  {b.instagramUrl ? <span className="text-xs text-muted-foreground">{b.instagramUrl.replace(/^https?:\/\/(www\.)?/, "")}</span> : null}
                </label>
              ))}
            </div>
          )}
          {info.booths.length === 1 && (
            <p className="text-sm">
              부스 {info.booths[0].code ? `${info.booths[0].code} ` : ""}
              {info.booths[0].name}
            </p>
          )}

          <div className="space-y-2">
            <p className="text-sm font-semibold">옮길 브랜드</p>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="브랜드 이름으로 찾기" aria-label="브랜드 이름으로 찾기" />
            <div className="divide-y divide-border rounded-xl border border-border">
              {brands.map((b) => {
                const on = picked?.kind === "existing" && picked.exhibitorId === b.exhibitorId;
                return (
                  <button
                    key={b.exhibitorId}
                    type="button"
                    onClick={() => setPicked({ kind: "existing", exhibitorId: b.exhibitorId, name: b.name })}
                    className={`block w-full px-3 py-2 text-left text-sm ${on ? "bg-primary/10 font-semibold" : ""}`}
                  >
                    {b.name}
                    <span className="ml-2 text-xs text-muted-foreground">
                      출전 {b.appearances}회
                      {b.instagramUrl ? `, ${b.instagramUrl.replace(/^https?:\/\/(www\.)?instagram\.com\//, "@").replace(/[/?].*$/, "")}` : ""}
                      {b.sameFair ? `, 이 행사 참가 "${b.sameFair.displayName}" ${b.sameFair.booths ? `부스 ${b.sameFair.booths}곳` : "부스 없음"}` : ""}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setPicked({ kind: "new" })}
                className={`block w-full px-3 py-2 text-left text-sm ${picked?.kind === "new" ? "bg-primary/10 font-semibold" : ""}`}
              >
                새 브랜드로 떼기
              </button>
            </div>
            {picked?.kind === "new" && (
              <div className="space-y-2 rounded-xl bg-secondary/50 p-3">
                <Input value={newBrand.name} onChange={(e) => setNewBrand((s) => ({ ...s, name: e.target.value }))} aria-label="새 브랜드 이름" placeholder="새 브랜드 이름" />
                <Input value={newBrand.instagramUrl} onChange={(e) => setNewBrand((s) => ({ ...s, instagramUrl: e.target.value }))} aria-label="인스타 주소" placeholder="인스타 주소(없으면 비워요)" />
                <Input value={newBrand.websiteUrl} onChange={(e) => setNewBrand((s) => ({ ...s, websiteUrl: e.target.value }))} aria-label="웹 주소" placeholder="웹 주소(없으면 비워요)" />
              </div>
            )}
          </div>

          {lines && (
            <ul role="status" className="space-y-1 rounded-xl border border-border p-3 text-sm">
              {lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!picked || boothIds.size === 0 || !!busy} onClick={() => run(false)}>
              {busy === "preview" ? <Loader2 className="animate-spin" /> : "미리보기"}
            </Button>
            <Button disabled={!lines || !!busy} onClick={() => run(true)}>
              {busy === "apply" ? <Loader2 className="animate-spin" /> : "이대로 옮기기"}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
