// 브랜드 파트너 연락 금지: 승인자만 바꾸고, 연락 보드와 같은 길로 저장하며 기록 한 줄을 남긴다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRepository } from "@/lib/repositories";
import { planFromRepository } from "@/lib/exhibitor/service";

const h = vi.hoisted(() => ({ actor: "ted@roam.kr" as string | null }));
vi.mock("@/lib/api/http", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api/http")>();
  return { ...mod, requireAdmin: async () => null, getAdminActor: async () => h.actor };
});

import { POST } from "./route";

const post = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/admin/partners/do-not-contact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(async () => {
  // mock 저장소의 브랜드 그래프는 비어 있다. 부스로 브랜드와 출전을 만든다(백필과 같은 계획).
  const repo = await getRepository();
  if ((await repo.loadExhibitorGraph()).participants.length === 0) await repo.applyExhibitorPlan((await planFromRepository(repo)).plan);
  vi.stubEnv("SLACK_APPROVER_USER_IDS", "UTED");
  vi.stubEnv("ADMIN_SLACK_USER_IDS", "ted@roam.kr:UTED");
  h.actor = "ted@roam.kr";
});

describe("POST /api/admin/partners/do-not-contact", () => {
  it("승인자가 아니면 403, 저장하지 않는다", async () => {
    const repo = await getRepository();
    const ex = (await repo.loadExhibitorGraph()).participants[0].exhibitorId;
    h.actor = "someone@roam.kr";
    const res = await post({ exhibitorId: ex, on: true });
    expect(res.status).toBe(403);
    expect((await repo.listBrandOutreach([ex]))[0]?.doNotContact ?? false).toBe(false);
  });

  it("승인자는 연락 금지로 두고 풀 수 있다. 같은 값이면 409, 기록이 남는다", async () => {
    const repo = await getRepository();
    const ex = (await repo.loadExhibitorGraph()).participants[1].exhibitorId;
    const on = await post({ exhibitorId: ex, on: true });
    expect(on.status).toBe(200);
    expect((await repo.listBrandOutreach([ex]))[0].doNotContact).toBe(true);
    expect((await repo.listBrandOutreachLogs([ex])).some((l) => l.summary.includes("연락하지 않기로 함"))).toBe(true);
    expect((await post({ exhibitorId: ex, on: true })).status).toBe(409);
    expect((await post({ exhibitorId: ex, on: false })).status).toBe(200);
    expect((await repo.listBrandOutreach([ex]))[0].doNotContact).toBe(false);
  });

  it("옛 부스 키 모드(brand_contact)면 서버도 409로 거절하고 저장하지 않는다", async () => {
    const repo = await getRepository();
    const ex = (await repo.loadExhibitorGraph()).participants[2].exhibitorId;
    const spy = vi.spyOn(repo, "hasParticipantOutreach").mockResolvedValue(false);
    try {
      const res = await post({ exhibitorId: ex, on: true });
      expect(res.status).toBe(409);
    } finally {
      spy.mockRestore();
    }
    expect((await repo.listBrandOutreach([ex]))[0]?.doNotContact ?? false).toBe(false);
  });

  it("출전이 없는 브랜드는 404", async () => {
    expect((await post({ exhibitorId: "no-such-brand", on: true })).status).toBe(404);
  });
});
