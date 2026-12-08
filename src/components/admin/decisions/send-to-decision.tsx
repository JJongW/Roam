"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import type { DecisionItem, MoveToDecisionInput } from "@/lib/admin/decision-inbox";

/**
 * 결정으로 넘기기 공용 함수(0096, PRD 인터뷰 17). VOC 의견, 지표 경고 어디서든 이것 하나로 넘긴다.
 * 같은 출처가 이미 열려 있으면 서버가 새 줄 없이 그 줄을 돌려준다(already).
 */
export async function moveToDecision(input: MoveToDecisionInput): Promise<{ state: "created" | "already"; item: DecisionItem }> {
  return api.post("/api/admin/decision-inbox", input);
}

/** "결정으로 넘기기" 단추. 누르면 한 번 넘기고 "넘겼어요"로 바뀐다. 사람이 누르는 일이라 자동으로 넘기지 않는다. */
export function SendToDecisionButton({ input, className }: { input: MoveToDecisionInput; className?: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const send = async () => {
    setState("busy");
    try {
      const r = await moveToDecision(input);
      setState("done");
      toast.success(r.state === "already" ? "이미 결정으로 넘어가 있어요" : "결정으로 넘겼어요", {
        action: { label: "기획과 결정으로", onClick: () => window.location.assign("/admin/decisions") },
      });
    } catch (e) {
      setState("idle");
      toast.error(e instanceof ApiClientError ? e.error.message : "결정으로 넘기지 못했어요");
    }
  };
  if (state === "done") {
    return (
      <Link href="/admin/decisions" className={className ?? "text-xs font-semibold text-primary hover:underline"}>
        넘겼어요
      </Link>
    );
  }
  return (
    <Button size="sm" variant="outline" className={className} disabled={state === "busy"} onClick={send}>
      결정으로 넘기기
    </Button>
  );
}
