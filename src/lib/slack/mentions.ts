// 누구를 언제 부르나 — 봇 멘션 규칙 한 곳. 순수 — env는 인자로 받는다.
// 2026-12-22 Ted 결정(봇 기획서 공통 규칙 11: 멘션은 행동이 필요한 사람에게만). 설계: docs/decisions/2026-12-22_슬랙-봇-공통-기반.md
//
// 사람은 둘(Ted, 문무)이고 슬랙 사용자 id는 이미 쓰던 env에서 꺼낸다. 새 env를 두지 않는다(12-25 Ted 지적: 같은 id를 두 번 넣게 됨).
//   문무 = SLACK_CHAMSAE_PARTNER_USER_IDS의 첫 id(참새가 부르는 동업자), Ted = SLACK_APPROVER_USER_IDS 가운데 동업자가 아닌 첫 id.
// id가 없는 사람은 부르지 않는다(본문은 그대로 가고, missing에 이름이 남는다). 담당은 할 일의 assignee 글(Ted, 문무 같은 이름)이나 슬랙 id(U…)다.
// 규칙을 바꾸려면 MENTION_RULES만 고친다. 봇 코드에 사람 id나 "누구를 부를지"를 따로 두지 않는다.

export const SLACK_PEOPLE = {
  ted: { label: "Ted", aliases: ["ted", "테드"] },
  munmu: { label: "문무", aliases: ["문무", "munmu"] },
} as const;

export type SlackPerson = keyof typeof SLACK_PEOPLE;
export const SLACK_PERSON_NAMES = Object.keys(SLACK_PEOPLE) as SlackPerson[];

/**
 * 부를 대상.
 * - none: 부르지 않는다
 * - owner: 담당 한 사람(담당이 없으면 부르지 않는다)
 * - owner-or-both: 담당, 담당이 없으면 두 사람
 * - both: 두 사람
 * - ted: Ted만
 */
export type MentionTarget = "none" | "owner" | "owner-or-both" | "both" | "ted";

/** 멘션이 붙는 자리. 봇 기획서(01~05)에서 멘션을 말한 자리만 둔다. 나머지 글은 부르지 않는다. */
export const MENTION_RULES = {
  /** 달력토끼 아침 브리핑과 18시 D-1 알림의 할 일 줄(01 §5.4, §6). */
  "tokki.task-line": { target: "owner", note: "할 일 줄마다 담당" },
  /** 달력토끼 마감 3일 지남 에스컬(01 §6 c). 담당과 상대방, 곧 두 사람. */
  "tokki.escalation": { target: "both", note: "담당과 상대방" },
  /** 우편펭귄 아침 리포트의 24시간 넘은 처리 필요 건(02 §6.5). */
  "penguin.stale-reply": { target: "owner-or-both", note: "방치 건 담당" },
  /** 지표부엉이 즉시 경보: 플랫폼 전체 이벤트 0건, 수집 중단(03 §6). */
  "owl.collection-down": { target: "both", note: "두 사람" },
  /** 점검비버 게시 예정 6시간 전까지 결정 없는 승인 건(05 §6). */
  "beaver.publish-soon": { target: "owner-or-both", note: "승인 담당" },
  /** 점검비버 Aside 감시 알림: 디스크, 멈춤(12-25 Ted 결정: 두 사람). */
  "beaver.aside-watch": { target: "both", note: "두 사람" },
  /** 점검비버 연락 대기 숫자(05 §3, 00 §4). 알림과 처리는 우편펭귄 몫이라 부르지 않는다. */
  "beaver.contact-count": { target: "none", note: "숫자만" },
  /** 봇 실패 알림(공통 규칙 9). 실패 사실을 남기는 글이라 부르지 않는다. 반복되면 같은 메시지 숫자가 오른다. */
  "common.failure": { target: "none", note: "알림만" },
  /** 브리핑, 소식, 상태 메시지 본문. */
  "common.briefing": { target: "none", note: "본문은 부르지 않음" },
} as const satisfies Record<string, { target: MentionTarget; note: string }>;

export type MentionEvent = keyof typeof MENTION_RULES;

type Env = Record<string, string | undefined>;

const USER_ID = /^[UW][A-Z0-9]{6,}$/;

const idList = (raw: string | undefined): string[] =>
  (raw ?? "").split(",").map((x) => x.trim()).filter((x) => USER_ID.test(x));

/** 사람 → 슬랙 id. 있던 env(승인자, 참새 동업자)에서 꺼낸다. 모르면 null. */
export function slackIdOf(person: SlackPerson, env: Env): string | null {
  const partners = idList(env.SLACK_CHAMSAE_PARTNER_USER_IDS);
  if (person === "munmu") return partners[0] ?? null;
  return idList(env.SLACK_APPROVER_USER_IDS).find((id) => !partners.includes(id)) ?? null;
}

/** Aside가 쓰는 슬랙 계정 = Ted 계정(12-22 Ted 결정). SLACK_ASIDE_USER_ID가 있으면 그 값, 없으면 Ted id. */
export function asideUserIdOf(env: Env): string | null {
  return env.SLACK_ASIDE_USER_ID?.trim() || slackIdOf("ted", env);
}

/** 사람 이름이나 슬랙 id → 사람 열쇠 또는 슬랙 id. 모르면 null. */
export function resolveOwner(owner: string | null | undefined): SlackPerson | `id:${string}` | null {
  const raw = owner?.trim().replace(/^@/, "");
  if (!raw) return null;
  const bare = raw.replace(/^<@([A-Z0-9]+)>$/, "$1");
  if (USER_ID.test(bare)) return `id:${bare}`;
  const lower = raw.toLowerCase();
  for (const p of SLACK_PERSON_NAMES) if ((SLACK_PEOPLE[p].aliases as readonly string[]).includes(lower)) return p;
  return null;
}

export interface Mentions {
  /** 글 앞에 붙일 "<@U1> <@U2>". 부를 사람이 없으면 빈 글. */
  text: string;
  userIds: string[];
  /** 불러야 했는데 슬랙 id가 env에 없어 못 부른 사람(또는 못 알아본 담당 이름). 로그용. */
  missing: string[];
}

export function mentionsFor(event: MentionEvent, opts: { env: Env; owner?: string | null }): Mentions {
  const target = MENTION_RULES[event].target as MentionTarget;
  const missing: string[] = [];
  const idOf = (p: SlackPerson): string | null => {
    const id = slackIdOf(p, opts.env);
    if (id) return id;
    missing.push(SLACK_PEOPLE[p].label);
    return null;
  };
  const owner = resolveOwner(opts.owner);
  if (opts.owner?.trim() && !owner) missing.push(opts.owner.trim());
  const ownerId = (): string | null => (owner ? (owner.startsWith("id:") ? owner.slice(3) : idOf(owner as SlackPerson)) : null);

  let ids: (string | null)[] = [];
  if (target === "owner") ids = [ownerId()];
  else if (target === "owner-or-both") ids = owner ? [ownerId()] : SLACK_PERSON_NAMES.map(idOf);
  else if (target === "both") ids = [owner ? ownerId() : null, ...SLACK_PERSON_NAMES.map(idOf)];
  else if (target === "ted") ids = [idOf("ted")];

  const userIds = [...new Set(ids.filter((x): x is string => !!x))];
  return { text: userIds.map((id) => `<@${id}>`).join(" "), userIds, missing: [...new Set(missing)] };
}
