"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";

/**
 * 연락 금지(승인 필요). 한 번 누르면 확인 줄이 열리고, 확인을 눌러야 저장한다.
 * 서버가 승인자(슬랙 승인자와 이어진 관리자)인지 다시 본다.
 */
export function DoNotContactButton({
  exhibitorId,
  name,
  on,
  canApprove,
  canSave,
}: {
  exhibitorId: string;
  name: string;
  on: boolean;
  canApprove: boolean;
  canSave: boolean;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const next = !on;

  async function save() {
    setBusy(true);
    try {
      await api.post("/api/admin/partners/do-not-contact", { exhibitorId, on: next });
      toast.success(next ? `${name}을 연락 금지로 뒀어요` : `${name}의 연락 금지를 풀었어요`);
      setAsking(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  const blocked = !canSave
    ? "연락 금지는 브랜드 연락처 표(brand_outreach)가 있어야 저장돼요"
    : !canApprove
      ? "승인 권한이 있는 관리자(슬랙 승인자와 이어진 계정)만 바꿀 수 있어요"
      : null;

  if (!asking)
    return (
      <span className="grid gap-1">
        <Button size="sm" variant="outline" disabled={!!blocked} onClick={() => setAsking(true)}>
          {on ? "연락 금지 풀기" : "연락 금지로"}
        </Button>
        {blocked && <small className="text-[11px] text-muted-foreground">{blocked}</small>}
      </span>
    );
  return (
    <span role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs">
      <span className="font-semibold text-destructive">
        {next ? "모든 행사에서 이 브랜드에 연락하지 않게 돼요. 다시 연락할 곳에서도 빠져요." : "연락 금지를 풀면 다음 행사에 다시 물을 수 있어요."}
      </span>
      <Button size="sm" variant={next ? "destructive" : "default"} disabled={busy} onClick={save}>
        {busy ? <Loader2 className="animate-spin" /> : next ? "승인하고 연락 금지로" : "승인하고 풀기"}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
        그만두기
      </Button>
    </span>
  );
}

/** 허락 철회 기록: 그 출전의 허락 상태를 "철회"로 바꾸고 기록 한 줄을 남긴다(연락 보드와 같은 동작). */
export function WithdrawButton({ participantId, fairName }: { participantId: string; fairName: string }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const r = await api.post<{ results: unknown[]; skipped: { reason: string }[] }>("/api/admin/brands/contacts/actions", {
        targets: [{ participantId }],
        action: { type: "set-status", status: "withdrawn" },
      });
      if (r.skipped.length) toast.warning(r.skipped[0].reason);
      else toast.success(`${fairName} 허락을 철회로 기록했어요`);
      setAsking(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "기록하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  if (!asking)
    return (
      <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
        허락 철회 기록
      </Button>
    );
  return (
    <span className="flex flex-wrap items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-xs">
      <span className="font-semibold">{fairName} 허락을 철회로 바꿔요. 그 행사 사진과 글은 더 쓰지 않아요.</span>
      <Button size="sm" disabled={busy} onClick={save}>
        {busy ? <Loader2 className="animate-spin" /> : "철회로 기록"}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
        그만두기
      </Button>
    </span>
  );
}
