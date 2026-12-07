"use client";

// 영업 건 화면의 버튼과 폼(2026-12-08 PRD 인터뷰 13, 영업 시안 A + B의 버튼). 저장은 관리자 API, 규칙은 서버(lib/admin/sales.ts)가 다시 본다.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiClientError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import type { SalesDealStage, SalesDealStatus } from "@/lib/types";
import { ro } from "@/lib/admin/sales";

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiClientError ? e.error.message : fallback);

function useSend() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function send(url: string, body: unknown | undefined, done: string): Promise<boolean> {
    setBusy(true);
    try {
      await api.post(url, body);
      toast.success(done);
      router.refresh();
      return true;
    } catch (e) {
      toast.error(errMsg(e, "저장하지 못했어요"));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, send };
}

const inputCls = "h-9 w-full rounded-lg border border-border bg-card px-3 text-sm";

/** 영업 건 넣기 폼. 브랜드 파트너 상세의 "이 브랜드로 영업 건 만들기"는 같은 폼을 브랜드와 행사가 채워진 채로 연다. */
export function DealForm({
  brands,
  fairs,
  products,
  prefill,
  disabledReason,
  closeHref,
}: {
  brands: { id: string; name: string }[];
  fairs: { id: string; name: string }[];
  products: { key: string; label: string }[];
  prefill: { brandId: string | null; fairId: string | null };
  disabledReason: string | null;
  closeHref: string;
}) {
  const router = useRouter();
  const pre = prefill.brandId ? brands.find((b) => b.id === prefill.brandId) : undefined;
  const [kind, setKind] = useState<"brand" | "organizer">("brand");
  const [name, setName] = useState(pre?.name ?? "");
  const [product, setProduct] = useState(products[0]?.key ?? "brand-article");
  const [tier, setTier] = useState<"pilot" | "paid">("pilot");
  const [fair, setFair] = useState(prefill.fairId && fairs.some((f) => f.id === prefill.fairId) ? prefill.fairId : "");
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const brand = kind === "brand" ? brands.find((b) => b.name === name.trim()) : undefined;
    if (kind === "brand" && !brand) {
      toast.error("브랜드 파트너 목록에 있는 이름을 골라 주세요");
      return;
    }
    setBusy(true);
    try {
      const r = await api.post<{ deal: { id: string } }>("/api/admin/sales/deals", {
        kind,
        exhibitorId: brand?.id ?? null,
        counterpart: brand?.name ?? name.trim(),
        product,
        tier,
        exhibitionId: fair || null,
        nextDueOn: due || null,
        note: note.trim() || null,
      });
      toast.success("영업 건을 넣었어요");
      router.push(`/admin/revenue?deal=${r.deal.id}`);
      router.refresh();
    } catch (err) {
      toast.error(errMsg(err, "넣지 못했어요"));
    } finally {
      setBusy(false);
    }
  }

  const seg = (on: boolean) =>
    on ? "rounded-full border border-foreground bg-foreground px-3 py-1 text-xs font-semibold text-background" : "rounded-full border border-border px-3 py-1 text-xs";

  return (
    <form onSubmit={submit} className="grid gap-3" aria-label="영업 건 넣기">
      <h3 className="text-base font-bold">영업 건 넣기</h3>
      <div className="grid gap-1 text-xs">
        <span className="font-medium text-muted-foreground">상대</span>
        <div className="flex gap-1">
          <button type="button" className={seg(kind === "brand")} onClick={() => setKind("brand")} aria-pressed={kind === "brand"}>
            브랜드
          </button>
          <button type="button" className={seg(kind === "organizer")} onClick={() => setKind("organizer")} aria-pressed={kind === "organizer"}>
            주최사
          </button>
        </div>
      </div>
      <label className="grid gap-1 text-xs">
        <span className="font-medium text-muted-foreground">{kind === "brand" ? "브랜드 찾기(브랜드 파트너 목록에서)" : "주최사 이름(주최사는 표가 없어 이름만 적어요)"}</span>
        <input
          className={inputCls}
          value={name}
          onChange={(e) => setName(e.target.value)}
          list={kind === "brand" ? "sales-brand-list" : undefined}
          placeholder="이름으로 찾기"
          required
          maxLength={200}
        />
        {kind === "brand" && (
          <datalist id="sales-brand-list">
            {brands.map((b) => (
              <option key={b.id} value={b.name} />
            ))}
          </datalist>
        )}
      </label>
      <label className="grid gap-1 text-xs">
        <span className="font-medium text-muted-foreground">상품(단가표 §3-3)</span>
        <select className={inputCls} value={product} onChange={(e) => setProduct(e.target.value)}>
          {products.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-1 text-xs">
        <span className="font-medium text-muted-foreground">값 단계</span>
        <div className="flex gap-1">
          <button type="button" className={seg(tier === "pilot")} onClick={() => setTier("pilot")} aria-pressed={tier === "pilot"}>
            파일럿(0원, 바터)
          </button>
          <button type="button" className={seg(tier === "paid")} onClick={() => setTier("paid")} aria-pressed={tier === "paid"}>
            유료
          </button>
        </div>
      </div>
      <label className="grid gap-1 text-xs">
        <span className="font-medium text-muted-foreground">행사(선택)</span>
        <select className={inputCls} value={fair} onChange={(e) => setFair(e.target.value)}>
          <option value="">고르지 않음</option>
          {fairs.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs">
        <span className="font-medium text-muted-foreground">다음 할 날(비우면 단계 기한으로 세요)</span>
        <input type="date" className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      <label className="grid gap-1 text-xs">
        <span className="font-medium text-muted-foreground">메모</span>
        <textarea
          className="min-h-16 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="상대가 원하는 것(§4-3 2단계 세 질문)"
          maxLength={2000}
        />
      </label>
      {disabledReason && <p className="text-xs text-warning">{disabledReason}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !!disabledReason}>
          {busy ? <Loader2 className="animate-spin" /> : "넣기"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => router.push(closeHref)}>
          닫기
        </Button>
      </div>
    </form>
  );
}

/** 보드 카드와 상세의 단계 옮기기, 멈춤, 놓침 버튼. */
export function DealMoveButtons({
  id,
  status,
  prev,
  next,
}: {
  id: string;
  status: SalesDealStatus;
  prev: { key: SalesDealStage; label: string } | null;
  next: { key: SalesDealStage; label: string } | null;
}) {
  const { busy, send } = useSend();
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState("");
  const url = `/api/admin/sales/deals/${id}`;

  if (asking)
    return (
      <span className="grid gap-1.5">
        <input className={inputCls} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="놓친 이유" maxLength={1000} aria-label="놓친 이유" />
        <span className="flex gap-1">
          <Button
            size="sm"
            variant="destructive"
            disabled={busy || !why.trim()}
            onClick={async () => {
              if (await send(url, { type: "status", status: "lost", lostReason: why }, "놓침으로 뒀어요")) setAsking(false);
            }}
          >
            놓침으로
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
            그만두기
          </Button>
        </span>
      </span>
    );

  if (status !== "open")
    return (
      <Button size="sm" variant="outline" disabled={busy} onClick={() => send(url, { type: "status", status: "open" }, "다시 열었어요")}>
        다시 열기
      </Button>
    );

  return (
    <span className="flex flex-wrap gap-1">
      {prev && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => send(url, { type: "move", to: prev.key }, `${ro(prev.label)} 옮겼어요`)}>
          이전 단계
        </Button>
      )}
      {next && (
        <Button size="sm" disabled={busy} onClick={() => send(url, { type: "move", to: next.key }, `${ro(next.label)} 옮겼어요`)}>
          {ro(next.label)}
        </Button>
      )}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => send(url, { type: "status", status: "paused" }, "멈췄어요")}>
        멈춤
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(true)}>
        놓침
      </Button>
    </span>
  );
}

/** 표시 문구 확인(비면 6 제작 게재로 못 넘어가요). */
export function DisclosureButton({ id, checked, locked }: { id: string; checked: boolean; locked: boolean }) {
  const { busy, send } = useSend();
  const url = `/api/admin/sales/deals/${id}`;
  if (checked)
    return (
      <Button size="sm" variant="ghost" disabled={busy || locked} onClick={() => send(url, { type: "disclosure", checked: false }, "표시 문구 확인을 지웠어요")}>
        확인 지우기
      </Button>
    );
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => send(url, { type: "disclosure", checked: true }, "표시 문구를 확인했어요")}>
      표시 문구 확인함
    </Button>
  );
}

/** 받은 돈 한 줄 넣기(선금, 잔금, 기타). */
export function PaymentForm({ dealId }: { dealId: string }) {
  const { busy, send } = useSend();
  const [kind, setKind] = useState("advance");
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState("");
  const [receipt, setReceipt] = useState("");
  const [note, setNote] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(amount.replace(/[^0-9]/g, ""));
    if (!amount.trim() || !Number.isFinite(n)) {
      toast.error("받은 돈을 원 단위 숫자로 적어 주세요");
      return;
    }
    const okd = await send(
      `/api/admin/sales/deals/${dealId}/payments`,
      { kind, amountKrw: n, receivedOn: on, withholdingReceiptOn: receipt || null, note: note.trim() || null },
      "받은 돈을 한 줄 넣었어요",
    );
    if (okd) {
      setAmount("");
      setOn("");
      setReceipt("");
      setNote("");
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2" aria-label="받은 돈 넣기">
      <label className="grid gap-1 text-xs">
        <span className="text-muted-foreground">종류</span>
        <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="advance">선금</option>
          <option value="balance">잔금</option>
          <option value="other">기타</option>
        </select>
      </label>
      <label className="grid gap-1 text-xs">
        <span className="text-muted-foreground">받은 돈(원, 원천징수 뒤 입금액)</span>
        <input className={inputCls} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      <label className="grid gap-1 text-xs">
        <span className="text-muted-foreground">받은 날</span>
        <input type="date" className={inputCls} value={on} onChange={(e) => setOn(e.target.value)} required />
      </label>
      <label className="grid gap-1 text-xs">
        <span className="text-muted-foreground">원천징수영수증 받은 날(선택)</span>
        <input type="date" className={inputCls} value={receipt} onChange={(e) => setReceipt(e.target.value)} />
      </label>
      <label className="grid gap-1 text-xs sm:col-span-2">
        <span className="text-muted-foreground">메모(선택)</span>
        <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </label>
      <div>
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : "한 줄 넣기"}
        </Button>
      </div>
    </form>
  );
}

/** 변경 이력 한 줄 되돌리기(영업 건, 받은 돈, 역할 표가 같이 쓴다). */
export function UndoButton({ changeId, disabled, title }: { changeId: string; disabled?: boolean; title?: string }) {
  const { busy, send } = useSend();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy || disabled}
      title={title}
      onClick={() => send(`/api/admin/changes/${encodeURIComponent(changeId)}/undo`, undefined, "되돌렸어요")}
    >
      되돌리기
    </Button>
  );
}
