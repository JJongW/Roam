import { z } from "zod";
import { getAdminActor, ok, parseBody, requireAdmin, withErrorBoundary } from "@/lib/api/http";
import { getRepository } from "@/lib/repositories";
import { adminEmailAllowlist } from "@/lib/env";
import { buildPeople } from "@/lib/admin/settings";
import { changeRole } from "@/lib/admin/roles-service";
import { writeFail } from "@/lib/admin/write-fail";

const perm = z.enum(["read", "edit", "approve", "destructive", "manage-roles"]);
const schema = z
  .object({
    /** 설정 화면의 사람 번호(메일을 주소와 화면에 싣지 않으려고 번호로 받는다). */
    person: z.string().min(1).max(10),
    change: z.discriminatedUnion("type", [
      z.object({ type: z.literal("role"), role: z.enum(["approver", "member", "proxy"]) }).strict(),
      z.object({ type: z.literal("permission"), permission: perm, allow: z.boolean() }).strict(),
      z.object({ type: z.literal("reset") }).strict(),
    ]),
  })
  .strict();

/**
 * 역할 표 바꾸기(0089, 2026-12-08 PRD 인터뷰 13 역할 시안 A). 슬랙 승인자와 이어진 관리자만(아니면 403).
 * 마지막 승인자 빼기, 자기 "권한 바꾸기" 끄기는 409. 바꾼 것은 변경 이력에 남고 그 줄에서 되돌린다.
 */
export async function POST(req: Request) {
  return withErrorBoundary(req, async () => {
    const denied = await requireAdmin("manage-roles");
    if (denied) return denied;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.res;
    const target = buildPeople(adminEmailAllowlist, process.env).find((p) => p.key === parsed.data.person);
    if (!target) return writeFail(404, "그 사람을 찾을 수 없어요. 새로 고쳐 주세요");
    const r = await changeRole(await getRepository(), {
      actor: await getAdminActor(),
      email: target.email,
      change: parsed.data.change,
      allowlist: adminEmailAllowlist,
      env: process.env,
    });
    return r.ok ? ok({ state: r.state }) : writeFail(r.status, r.reason);
  });
}
