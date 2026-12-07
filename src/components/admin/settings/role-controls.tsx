"use client";

// 설정 > 관리자와 권한의 역할 고르기, 권한 스위치, 기본값으로 돌리기(0089, 2026-12-08 역할 시안 A).
// 바꾸면 바로 저장하고 변경 이력에 남는다. 승인자인지, 마지막 승인자인지, 자기 "권한 바꾸기"인지는 서버가 다시 본다.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { AdminPermissionKey, AdminRoleKey } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ro } from "@/lib/admin/sales";

function useRoleSend(person: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function send(change: unknown, done: string) {
    setBusy(true);
    try {
      await api.post("/api/admin/roles", { person, change });
      toast.success(done);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "바꾸지 못했어요");
    } finally {
      setBusy(false);
    }
  }
  return { busy, send };
}

export function RoleSegment({
  person,
  role,
  roles,
  disabled,
}: {
  person: string;
  role: AdminRoleKey;
  roles: { key: AdminRoleKey; label: string }[];
  disabled: boolean;
}) {
  const { busy, send } = useRoleSend(person);
  return (
    <div className="flex gap-1" role="group" aria-label="역할">
      {roles.map((r) => (
        <button
          key={r.key}
          type="button"
          disabled={disabled || busy || r.key === role}
          aria-pressed={r.key === role}
          onClick={() => send({ type: "role", role: r.key }, `역할을 ${ro(r.label)} 바꿨어요`)}
          className={cn(
            "rounded-full border px-3 py-1 text-xs disabled:cursor-not-allowed",
            r.key === role ? "border-foreground bg-foreground font-semibold text-background" : "border-border disabled:opacity-50",
          )}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

export function PermissionSwitch({
  person,
  permission,
  what,
  checked,
  disabled,
}: {
  person: string;
  permission: AdminPermissionKey;
  what: string;
  checked: boolean;
  disabled: boolean;
}) {
  const { busy, send } = useRoleSend(person);
  return (
    <Switch
      checked={checked}
      disabled={disabled || busy}
      aria-label={`${what} ${checked ? "켜짐" : "꺼짐"}`}
      onCheckedChange={(v) => send({ type: "permission", permission, allow: v }, `"${what}" 칸을 ${v ? "켰어요" : "껐어요"}`)}
    />
  );
}

export function ResetOverrides({ person, disabled }: { person: string; disabled: boolean }) {
  const { busy, send } = useRoleSend(person);
  return (
    <Button size="sm" variant="outline" disabled={disabled || busy} onClick={() => send({ type: "reset" }, "역할 기본값으로 돌렸어요")}>
      역할 기본값으로 돌리기
    </Button>
  );
}
