// 영업 건 라우트: 넣기, 단계 옮기기, 6단계 표시 문구 가드, 변경 이력 줄에서 되돌리기, 표가 없을 때 503.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";

const h = vi.hoisted(() => ({ actor: "ted@roam.kr" as string | null }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, requireAdmin: async () => null, getAdminActor: async () => h.actor };
});

import { POST as create } from "./route";
import { POST as act } from "./[id]/route";
import { POST as pay } from "./[id]/payments/route";
import { POST as undo } from "../../changes/[id]/undo/route";

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const newDeal = async () => {
  const res = await create(
    new Request("http://localhost/api/admin/sales/deals", json({
      kind: "organizer",
      exhibitorId: null,
      counterpart: "주최사 하나",
      product: "organizer-guide",
      tier: "paid",
      exhibitionId: null,
      nextDueOn: null,
      note: null,
    })),
  );
  expect(res.status).toBe(201);
  return (await res.json()).data.deal.id as string;
};
const doAct = (id: string, body: unknown) => act(new Request(`http://localhost/api/admin/sales/deals/${id}`, json(body)), ctx(id));
const doUndo = (id: string) => undo(new Request(`http://localhost/api/admin/changes/${id}/undo`, { method: "POST" }), ctx(id));
const lastChange = async (entityId: string) => (await (await getRepository()).listChanges({ entityId, limit: 1 }))[0];

beforeEach(() => {
  h.actor = "ted@roam.kr";
});

describe("영업 건 라우트", () => {
  it("브랜드 건은 브랜드를 골라야 한다(400)", async () => {
    const res = await create(
      new Request("http://localhost/api/admin/sales/deals", json({
        kind: "brand", exhibitorId: null, counterpart: "x", product: "brand-article", tier: "pilot", exhibitionId: null, nextDueOn: null, note: null,
      })),
    );
    expect(res.status).toBe(400);
  });

  it("넣으면 만든 기록이 남고, 그 줄은 되돌릴 수 없다", async () => {
    const id = await newDeal();
    const c = await lastChange(id);
    expect(c.entity).toBe("sales_deal");
    expect((await doUndo(c.id)).status).toBe(409);
  });

  it("표시 문구 확인이 없으면 6 제작 게재로 못 넘어간다", async () => {
    const id = await newDeal();
    for (const to of ["first-talk", "one-pager", "terms", "quote"]) expect((await doAct(id, { type: "move", to })).status).toBe(200);
    const blocked = await doAct(id, { type: "move", to: "production" });
    expect(blocked.status).toBe(409);
    expect((await (await getRepository()).getSalesDeal(id))!.stage).toBe("quote");
    expect((await doAct(id, { type: "disclosure", checked: true })).status).toBe(200);
    expect((await doAct(id, { type: "move", to: "production" })).status).toBe(200);
    // 6단계에서는 확인을 지울 수 없다.
    expect((await doAct(id, { type: "disclosure", checked: false })).status).toBe(409);
  });

  it("옮김은 변경 이력 줄에서 되돌리고, 같은 줄을 두 번 되돌리지 않는다", async () => {
    const repo = await getRepository();
    const id = await newDeal();
    expect((await doAct(id, { type: "move", to: "first-talk" })).status).toBe(200);
    const move = await lastChange(id);
    expect(move.fieldDiffs.stage).toEqual({ before: "contact", after: "first-talk" });
    expect((await doUndo(move.id)).status).toBe(200);
    expect((await repo.getSalesDeal(id))!.stage).toBe("contact");
    const back = await lastChange(id);
    expect(back.reason).toContain(`되돌리기(${move.id})`);
    expect((await doUndo(move.id)).status).toBe(409);
  });

  it("받은 돈 한 줄을 넣고, 그 줄에서 되돌리면 지운다", async () => {
    const repo = await getRepository();
    const id = await newDeal();
    const res = await pay(
      new Request(`http://localhost/api/admin/sales/deals/${id}/payments`, json({ kind: "advance", amountKrw: 145050, receivedOn: "2026-12-08", withholdingReceiptOn: null, note: null })),
      ctx(id),
    );
    expect(res.status).toBe(201);
    const p = (await res.json()).data.payment;
    expect(await repo.listSalesDealPayments({ dealId: id })).toHaveLength(1);
    const c = (await repo.listChanges({ entity: "sales_deal_payment", entityId: p.id }))[0];
    expect((await doUndo(c.id)).status).toBe(200);
    expect(await repo.listSalesDealPayments({ dealId: id })).toHaveLength(0);
  });

  it("표가 없으면(0087 적용 전) 500이 아니라 503과 적용 안내", async () => {
    const repo = await getRepository();
    const spy = vi.spyOn(repo, "createSalesDeal").mockRejectedValue(Object.assign(new Error('relation "sales_deal" does not exist'), { code: "42P01" }));
    try {
      const res = await create(
        new Request("http://localhost/api/admin/sales/deals", json({
          kind: "organizer", exhibitorId: null, counterpart: "x", product: "organizer-guide", tier: "paid", exhibitionId: null, nextDueOn: null, note: null,
        })),
      );
      expect(res.status).toBe(503);
      expect((await res.json()).error.message).toContain("0087");
    } finally {
      spy.mockRestore();
    }
    const spy2 = vi.spyOn(repo, "getSalesDeal").mockRejectedValue(Object.assign(new Error("schema cache"), { code: "PGRST205" }));
    try {
      expect((await doAct("whatever", { type: "move", to: "terms" })).status).toBe(503);
    } finally {
      spy2.mockRestore();
    }
  });
});
