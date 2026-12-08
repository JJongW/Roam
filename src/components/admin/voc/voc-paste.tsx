"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";

/**
 * 인스타 DM 붙여 넣기(PRD 인터뷰 16). DM 읽기는 메타 권한 심사가 따로 필요해 사람이 붙여 넣는다.
 * 출처 "인스타 DM"과 붙여 넣은 사람이 남는다. 글은 고치지 않고 그대로 들어간다.
 */
export function VocPaste() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [author, setAuthor] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.post("/api/admin/voc", { text, author: author || undefined });
      setText("");
      setAuthor("");
      toast.success("VOC에 넣었어요");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiClientError ? e.error.message : "넣지 못했어요");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-2 rounded-xl border border-border bg-card p-4">
      <h2 className="font-semibold">인스타 DM 붙여 넣기</h2>
      <p className="text-xs text-muted-foreground">받은 DM 글을 그대로 붙여 넣어 주세요. 출처는 인스타 DM, 붙여 넣은 분이 같이 남아요.</p>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">DM 글</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          className="w-full rounded-lg border border-border bg-background p-2 text-sm"
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">보낸 계정(선택, 목록에서는 가려져요)</span>
        <input
          value={author}
          onChange={(e) => setAuthor(e.target.value)}
          placeholder="@계정"
          className="w-full rounded-lg border border-border bg-background p-2 text-sm"
        />
      </label>
      <Button size="sm" disabled={busy || !text.trim()} onClick={save}>
        붙여 넣기
      </Button>
    </section>
  );
}
