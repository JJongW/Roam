/**
 * 로미 말 라이브러리를 웹에서 부르는 한 곳(UI 28 로미 다시, 2026-12-13 Ted).
 *
 * - 문구와 쉬는 규칙은 Roam-design 고정 커밋의 생성본(`romi-lines.generated.ts`)이 정한다. 여기서 문장을 만들지 않는다.
 * - 기억(무엇을 언제 말했는지, 그냥 넘긴 횟수, "로미가 먼저 말 걸지 않기")은 이 브라우저 localStorage에 둔다(기기 저장, 28-06).
 *   로그아웃해도 남는다. 서버로 올리지 않는다.
 * - 하루는 박람회 현지 날짜(todayISO, 한국 시각)로 센다.
 *
 * 결정: docs/decisions/2026-12-13_UI28-로미-다시-웹.md
 */
import {
  emptyRomiMemory,
  pickRomiLine,
  recordRomiEngaged,
  recordRomiIgnored,
  recordRomiShown,
  renderRomiLine,
  ROMI_LINES,
  type RomiLineMemory,
  type RomiMoment,
  type RomiPick,
  type RomiPickInput,
} from "@/lib/romi/romi-lines.generated";

export type { RomiMoment, RomiPick, RomiPickInput };

const KEY = "roam.romi.lines";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readRomiMemory(): RomiLineMemory {
  const s = storage();
  if (!s) return emptyRomiMemory();
  try {
    const raw = s.getItem(KEY);
    if (!raw) return emptyRomiMemory();
    const v = JSON.parse(raw) as Partial<RomiLineMemory>;
    return {
      shown: Array.isArray(v.shown) ? v.shown : [],
      ignored:
        v.ignored && typeof v.ignored.day === "string" && typeof v.ignored.count === "number"
          ? v.ignored
          : { day: "", count: 0 },
      proactiveOff: v.proactiveOff === true,
    };
  } catch {
    return emptyRomiMemory();
  }
}

function write(m: RomiLineMemory) {
  try {
    storage()?.setItem(KEY, JSON.stringify(m));
  } catch {
    /* 저장이 막힌 브라우저면 이번 열기에서만 기억한다 */
  }
}

/** 고정 커밋 라이브러리에 그 순간이 있는지. 아직 받지 않은 순간이면 앱은 그 자리를 비워 둔다(지어내지 않는다). */
export function hasRomiMoment(moment: string): moment is RomiMoment {
  return Object.prototype.hasOwnProperty.call(ROMI_LINES, moment);
}

/** 쉬는 규칙을 지킨 한 벌. 말하지 않을 때는 null. 기억은 바꾸지 않는다(띄운 뒤 romiShown). */
export function romiPick(moment: RomiMoment, input: RomiPickInput): RomiPick | null {
  return pickRomiLine(moment, input, readRomiMemory());
}


/**
 * 한 순간에 조건과 변수가 같은 항목이 여럿일 때(login-prompt의 after-heart와 sheet처럼) 자리로 항목을 정해 고른다.
 * 라이브러리 고르는 함수는 항목을 고를 길이 없어서(가장 구체적인 항목, 같으면 파일 순서) 여기서 그 항목만 본다.
 * 쉬는 규칙이 없는(cap, once 없음) 순간에만 쓴다. 벌은 고르는 함수와 같이 가장 오래전에 쓴 것.
 */
export function romiPickItem(
  moment: RomiMoment,
  itemId: string,
  input: RomiPickInput,
  memory: RomiLineMemory = readRomiMemory(),
): RomiPick | null {
  const def = ROMI_LINES[moment];
  const item = def?.items.find((it) => it.id === itemId);
  if (!def || !item || def.cap || def.once) return null;
  const vars = input.vars ?? {};
  if (!item.vars.every((v) => (vars[v] ?? "").trim() !== "")) return null;
  let line = item.lines[0];
  let oldest = Infinity;
  for (const l of item.lines) {
    let at = -1;
    memory.shown.forEach((x, i) => {
      if (x.item === item.id && x.line === l.id) at = i;
    });
    if (at < oldest) {
      oldest = at;
      line = l;
    }
  }
  return {
    moment,
    item: item.id,
    line: line.id,
    place: item.place,
    cap: null,
    key: "",
    text: renderRomiLine(line.text, vars),
    ...(line.body !== undefined ? { body: renderRomiLine(line.body, vars) } : {}),
  };
}

/** 고른 항목의 자리표시 이름들(셋 이상을 둘로 줄여 말하지 않게 부르는 쪽이 확인한다). */
export function romiItemVars(moment: string, itemId: string): string[] {
  if (!hasRomiMoment(moment)) return [];
  return ROMI_LINES[moment].items.find((it) => it.id === itemId)?.vars ?? [];
}

export function romiShown(pick: RomiPick, input: RomiPickInput) {
  write(recordRomiShown(readRomiMemory(), pick, input));
}

/** 먼저 건 말이 아무 반응 없이 접히거나 닫혔을 때. 두 번이면 그날은 먼저 말하지 않는다. */
export function romiIgnored(day: string) {
  write(recordRomiIgnored(readRomiMemory(), day));
}

/** 먼저 건 말의 동작을 눌렀을 때. */
export function romiEngaged(day: string) {
  write(recordRomiEngaged(readRomiMemory(), day));
}

/** 28-06 "로미가 먼저 말 걸지 않기". 켜면 먼저 거는 말 0번, 부르면 오는 말은 그대로. */
export function romiProactiveOff(): boolean {
  return readRomiMemory().proactiveOff;
}

export function setRomiProactiveOff(off: boolean) {
  write({ ...readRomiMemory(), proactiveOff: off });
}

/**
 * 로미 줄 자리(제목 + 덧말)에 맞게 첫 문장에서 나눈다. 라이브러리 한 줄이 "A. B"면 제목 A, 덧말 "B."(Figma 28-01a, 28-05a).
 * body가 따로 있는 항목이면 그대로 쓴다.
 */
export function splitRomiLine(pick: Pick<RomiPick, "text" | "body">): { title: string; sub?: string } {
  if (pick.body) return { title: pick.text, sub: pick.body };
  const at = pick.text.indexOf(". ");
  if (at < 0) return { title: pick.text };
  const sub = pick.text.slice(at + 2).trim();
  return { title: pick.text.slice(0, at), sub: /[.?!]$/.test(sub) ? sub : `${sub}.` };
}

/** "18:00" → "오후 6시", "18:30" → "오후 6시 30분"(28-05 "오늘은 오후 6시에 닫아요"). */
export function clockKo(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const half = h < 12 ? "오전" : "오후";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${half} ${h12}시${m ? ` ${m}분` : ""}`;
}
