"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { ImagePlus, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { errorKindOf } from "@/components/common/api-error";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/provider";
import { useVisitStore, pushNote } from "@/lib/stores/visit";
import { useAuthStore } from "@/lib/stores/auth";
import {
  uploadNotePhoto,
  NOTE_PHOTO_MAX_COUNT,
  NOTE_PHOTO_MAX_MB,
} from "@/lib/notes/upload-photo";

/** Stable empty array so the store selector never returns a fresh reference. */
const EMPTY: string[] = [];

/**
 * Personal photo attachments for a booth note. Photos are downscaled in the
 * browser, uploaded to Cloudinary (roam/notes), and stored as URLs on the
 * visit record (synced to the server when signed in). Shared by the map popup
 * (compact) and the booth detail panel.
 *
 * 사진은 로그인해야 넣을 수 있다(Ted 12-08, 업로드 서명이 로그인을 요구함). 로그인 안 한 분이 사진 넣기를
 * 누르면 올리지 않고 안내 한 줄과 로그인 버튼(지금 화면 위 로그인 시트, 페이지 이동 없음 → 로그인 뒤 그대로 이 부스)을 보인다.
 * 올리는 중 401(세션 만료)도 같은 안내. 메모 글은 로그인 없이 그대로 쓴다.
 */
export function NotePhotos({
  boothId,
  compact = false,
}: {
  boothId: string;
  compact?: boolean;
}) {
  const t = useT();
  const user = useAuthStore((s) => s.user);
  // Select the raw value (stable ref) — applying `?? []` *inside* the selector
  // would return a fresh array each render and loop the store forever.
  const photos = useVisitStore((s) => s.records[boothId]?.photos) ?? EMPTY;
  const setPhotos = useVisitStore((s) => s.setPhotos);
  const [busy, setBusy] = useState(false);
  // 안내를 띄운 그때의 계정(로그인 안 했으면 null). 로그인해 계정이 바뀌면 안내가 저절로 사라진다.
  // 세션이 끝난 401은 화면의 user가 아직 남아 있어도 띄워야 해서 boolean이 아니라 계정으로 잰다.
  const [needLoginFor, setNeedLoginFor] = useState<string | null | undefined>(undefined);
  const needLogin = needLoginFor !== undefined && needLoginFor === (user?.id ?? null);
  const inputRef = useRef<HTMLInputElement>(null);

  const full = photos.length >= NOTE_PHOTO_MAX_COUNT;

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    if (busy) return; // 올리는 중에 또 고르면 개수 제한 계산이 어긋난다
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const room = NOTE_PHOTO_MAX_COUNT - photos.length;
    if (room <= 0) {
      toast.error(t("notes.photoMaxCount", { n: NOTE_PHOTO_MAX_COUNT }));
      return;
    }
    const picked = files.slice(0, room);
    setBusy(true);
    try {
      const urls: string[] = [];
      // 한 장이 실패해도 **올라간 장은 살린다**. 예전엔 for 루프 안에서 throw가
      // 나면 이미 끝난 업로드까지 통째로 버려서, 세 장을 기다린 사람이 아무것도
      // 못 건졌다. 현장 네트워크에서 가장 흔한 실패가 이 모양이다.
      let failed = 0;
      let offline = false;
      let unauthorized = false;
      for (const file of picked) {
        if (file.size > NOTE_PHOTO_MAX_MB * 1024 * 1024) {
          toast.error(t("notes.photoMaxSize", { mb: NOTE_PHOTO_MAX_MB }));
          continue;
        }
        try {
          urls.push(await uploadNotePhoto(file));
        } catch (e) {
          const kind = errorKindOf(e);
          if (kind === "UNAUTHORIZED") {
            // 세션이 끝났다. 나머지도 같은 답이라 멈추고 로그인 안내로 돌린다.
            unauthorized = true;
            break;
          }
          failed += 1;
          if (kind === "OFFLINE") offline = true;
        }
      }
      if (urls.length > 0) {
        const next = [...photos, ...urls].slice(0, NOTE_PHOTO_MAX_COUNT);
        setPhotos(boothId, next);
        if (user) void pushNote(boothId, {}); // 사진만 바뀜 — interest·verdict는 안 건드린다
        toast.success(
          urls.length > 1
            ? t("notes.photoAttachedN", { n: urls.length })
            : t("notes.photoAttached"),
        );
      }
      if (unauthorized) setNeedLoginFor(user?.id ?? null);
      if (failed > 0) {
        // 연결이 끊긴 거라면 그렇게 말한다 — 다시 눌러도 같은 결과다.
        toast.error(
          offline && urls.length === 0
            ? t("notes.photoFailedOffline")
            : urls.length > 0
              ? t("notes.photoFailedSome", { n: failed })
              : t("notes.photoFailed"),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  function remove(url: string) {
    setPhotos(
      boothId,
      photos.filter((p) => p !== url),
    );
    if (user) void pushNote(boothId, {}); // 사진만 바뀜 — interest·verdict는 안 건드린다
  }

  const thumb = compact ? "size-14" : "size-20";

  return (
    <div className={cn("flex flex-wrap gap-2", compact ? "mt-2" : "mt-1")}>
      {photos.map((url) => (
        <div
          key={url}
          className={cn(
            "group relative overflow-hidden rounded-lg border border-border bg-secondary",
            thumb,
          )}
        >
          <Image
            src={url}
            alt={t("notes.photoAria")}
            fill
            sizes="80px"
            className="object-cover"
            unoptimized
          />
          <button
            type="button"
            onClick={() => remove(url)}
            aria-label={t("notes.photoDelete")}
            className="absolute right-0.5 top-0.5 flex size-5 items-center justify-center rounded-full bg-black/55 text-white"
          >
            <X className="size-3" />
          </button>
        </div>
      ))}

      {!full && (
        <button
          type="button"
          onClick={() => {
            if (!user) {
              setNeedLoginFor(null);
              return;
            }
            inputRef.current?.click();
          }}
          disabled={busy}
          aria-label={t("notes.photoAdd")}
          className={cn(
            "flex flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border bg-card text-muted-foreground transition-colors active:bg-accent/40 disabled:opacity-60",
            thumb,
          )}
        >
          {busy ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <>
              <ImagePlus className="size-5" />
              {!compact && (
                <span className="text-[11px]">{t("notes.photoLabel")}</span>
              )}
            </>
          )}
        </button>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={onPick}
      />

      {needLogin && (
        <p className="w-full text-xs text-muted-foreground">
          {t("notes.photoLoginHint")}{" "}
          <button
            type="button"
            onClick={() => useAuthStore.getState().openLogin("note_photo")}
            className="font-semibold text-primary underline-offset-2 hover:underline"
          >
            {t("notes.photoLogin")}
          </button>
        </p>
      )}
    </div>
  );
}
