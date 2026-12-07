// 영업 건 표가 아직 없을 때(0087 적용 전): 읽기는 "적용 전"으로, 쓰기는 503으로. 던지지 않는다.
import { describe, expect, it } from "vitest";
import type { Repository } from "@/lib/repositories/types";
import { MissingTableError } from "@/lib/repositories/errors";
import { createDeal, loadSales } from "./sales-service";
import { loadRoleTables } from "./roles-service";

/** PostgREST가 돌려주는 모양 그대로의 에러(코드만 다르다). */
const pgError = (code: string, message: string) => Object.assign(new Error(message), { code });

function repoThrowing(err: unknown): Repository {
  const reject = async () => {
    throw err;
  };
  return {
    listSalesDeals: reject,
    listSalesDealPayments: reject,
    createSalesDeal: reject,
    listAdminRoles: reject,
    listAdminPermissionOverrides: reject,
    recordChange: async () => {},
  } as unknown as Repository;
}

describe("표가 없을 때", () => {
  it.each([
    ["42P01", 'relation "sales_deal" does not exist'],
    ["PGRST205", "Could not find the table 'public.sales_deal' in the schema cache"],
  ])("loadSales는 %s를 missing으로 바꾼다", async (code, message) => {
    expect(await loadSales(repoThrowing(pgError(code, message)))).toEqual({ state: "missing" });
  });

  it("저장소가 감싼 MissingTableError도 missing", async () => {
    expect(await loadSales(repoThrowing(new MissingTableError("sales_deal", "42P01")))).toEqual({ state: "missing" });
    expect(await loadRoleTables(repoThrowing(new MissingTableError("admin_role")))).toEqual({ state: "missing" });
  });

  it("다른 실패는 error로, 그래도 던지지 않는다", async () => {
    const r = await loadSales(repoThrowing(new Error("connection reset")));
    expect(r.state).toBe("error");
  });

  it("넣기는 503과 적용 안내", async () => {
    const r = await createDeal(
      repoThrowing(pgError("PGRST205", "schema cache")),
      { exhibitorId: null, counterpart: "주최사", kind: "organizer", product: "organizer-guide", tier: "paid", exhibitionId: null, nextDueOn: null, note: null },
      "ted@roam.kr",
    );
    expect(r).toMatchObject({ ok: false, status: 503 });
    if (!r.ok) expect(r.reason).toContain("0087");
  });
});
