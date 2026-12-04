"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

type Kind = "brand_intro" | "fair_roundup";

/**
 * 새 초안 하나를 워커에 맡긴다. 자동 편은 한 주에 한 편 점검이 알아서 만든다.
 * 종류를 고를 수 있다(2026-12-04). 고르지 않으면 워커가 지난 편과 다른 종류를 먼저 본다(select.ts kindOrder).
 */
export function GenerateArticleButton() {
  const [state, setState] = useState<"idle" | "busy" | "queued" | "error">("idle");
  async function run(kind?: Kind) {
    setState("busy");
    try {
      const res = await fetch("/api/admin/articles/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(kind ? { kind } : {}),
      });
      setState(res.ok ? "queued" : "error");
    } catch {
      setState("error");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="outline" size="sm" onClick={() => run()} disabled={state === "busy"}>
        새 초안 만들기
      </Button>
      <Button variant="outline" size="sm" onClick={() => run("fair_roundup")} disabled={state === "busy"}>
        박람회 모음으로
      </Button>
      <Button variant="outline" size="sm" onClick={() => run("brand_intro")} disabled={state === "busy"}>
        브랜드 소개로
      </Button>
      {state === "queued" && <span className="text-xs text-muted-foreground">워커에 맡겼어요. 몇 분 뒤 새로고침해 주세요.</span>}
      {state === "error" && <span className="text-xs text-destructive">맡기지 못했어요</span>}
    </div>
  );
}
