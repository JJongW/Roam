// 연결 확인 API: 같이 이으면 브랜드 셋 이상이 하나로 합쳐지는 짝은 한 번에 잇지 않는다(화면과 같은 mergeChains).
import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = vi.hoisted(() => ({ value: [] as unknown[] }));
const decide = vi.hoisted(() => vi.fn(async (id: string, decision: string) => ({ id, status: decision })));

vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, requireAdmin: async () => null, getAdminActor: async () => "ted@example.com" };
});
vi.mock("@/lib/admin/queues", () => ({ brandLinkRows: async () => rows.value }));
vi.mock("@/lib/repositories", () => ({ getRepository: async () => ({ decideExhibitorLinkCandidate: decide }) }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/brands/links", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

// 짝 c1: 가 → 나, 짝 c2: 나 → 다. 둘 다 이으면 가, 나, 다가 한 브랜드가 된다. 짝 c3: 라 → 마는 따로.
const row = (id: string, from: string, to: string) => ({ id, fromExhibitorId: from, target: { exhibitorId: to } });

beforeEach(() => {
  decide.mockClear();
  rows.value = [row("c1", "ga", "na"), row("c2", "na", "da"), row("c3", "ra", "ma")];
});

describe("POST /api/admin/brands/links — 셋 이상 합쳐짐", () => {
  it("셋 이상이 합쳐지는 짝을 같이 이으려 하면 하나도 하지 않고 400", async () => {
    const res = await post({ ids: ["c1", "c2"], decision: "approved" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(JSON.stringify(body)).toContain("셋 이상");
    expect(decide).not.toHaveBeenCalled();
  });

  it("하나씩 따로 이으면 된다", async () => {
    const res = await post({ ids: ["c1", "c3"], decision: "approved" });
    expect(res.status).toBe(200);
    expect(decide.mock.calls.map((c) => c[0])).toEqual(["c1", "c3"]);
  });

  it("다른 브랜드로 두기(rejected)는 묶여 있어도 막지 않는다", async () => {
    const res = await post({ ids: ["c1", "c2"], decision: "rejected" });
    expect(res.status).toBe(200);
    expect(decide).toHaveBeenCalledTimes(2);
  });
});
