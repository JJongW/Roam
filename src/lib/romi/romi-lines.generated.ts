// 자동 생성 — 직접 고치지 않는다. 원천 docs/content/romi-lines/, 생성 npm run build:romi-lines
// 웹은 이 파일 하나를 받아 쓴다(데이터 + 고르는 함수). 아래 함수 원본은 tools/romi-lines-picker.ts.


export type RomiPlace = "pill" | "line" | "bubble" | "card" | "sheet" | "toast" | "fullscreen";
export type RomiCap = "proactive" | "m4" | "opening";

export interface RomiLineDef { id: string; text: string; body?: string }
export interface RomiItemDef { id: string; when: string[]; vars: string[]; place: RomiPlace; lines: RomiLineDef[] }
export interface RomiOnce { per: "day" | "fair" | "ever"; key: string[]; max: number }
/** labels: 그 순간에 붙는 단추나 목록 줄 라벨(벌 없이 하나). 예: { skip: "닫기" } */
export interface RomiMomentDef { kind: string; cap: RomiCap | null; once: RomiOnce | null; labels: Record<string, string>; items: RomiItemDef[] }

/** 기기에 저장해 두는 기억. JSON 그대로 저장하고 읽는다. */
export interface RomiShown { moment: string; item: string; line: string; day: string; fair: string | null; key: string; cap: RomiCap | null }
export interface RomiLineMemory { shown: RomiShown[]; ignored: { day: string; count: number }; proactiveOff: boolean }

export interface RomiPickInput {
  /** 자리표시 값. {booth}면 { booth: "꽃잠" } */
  vars?: Record<string, string>;
  /** 조건. rules.json flags 이름(hasHearts 등) */
  flags?: string[];
  /** 그 박람회 현지 날짜 "YYYY-MM-DD". 하루 상한을 이 값으로 센다 */
  day: string;
  /** 박람회 id. "박람회마다 한 번" 규칙을 이 값으로 센다 */
  fair?: string | null;
}

export interface RomiPick { moment: string; item: string; line: string; text: string; body?: string; place: RomiPlace; cap: RomiCap | null; key: string }

const KEEP = 300;

export function emptyRomiMemory(): RomiLineMemory {
  return { shown: [], ignored: { day: "", count: 0 }, proactiveOff: false };
}

const DIGIT: Record<string, boolean | "rieul"> = { 0: true, 1: "rieul", 2: false, 3: true, 4: false, 5: false, 6: true, 7: "rieul", 8: "rieul", 9: false };

function batchim(before: string): boolean | "rieul" {
  const s = before.replace(/[\s’'"」)\]]+$/u, "");
  const ch = s.slice(-1);
  if (!ch) return false;
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 0xac00 && c <= 0xd7a3) {
    const jong = (c - 0xac00) % 28;
    return jong === 0 ? false : jong === 8 ? "rieul" : true;
  }
  return DIGIT[ch] ?? false;
}

/** {booth} 자리를 채우고 {은/는} 같은 조사를 앞 글자 받침에 맞춘다. */
export function renderRomiLine(text: string, vars: Record<string, string>): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(/\{([^{}]+)\}/g)) {
    out += text.slice(last, m.index);
    const t = m[1];
    if (t.includes("/")) {
      const [withB, without] = t.split("/");
      const b = batchim(out);
      out += t === "으로/로" ? (b === true ? withB : without) : b ? withB : without;
    } else out += vars[t] ?? "";
    last = (m.index ?? 0) + m[0].length;
  }
  return out + text.slice(last);
}

/**
 * 순간과 데이터를 받아 쉬는 규칙을 지킨 한 벌을 돌려준다. 말하지 않을 때는 null.
 * 1. 조건(when)과 변수가 다 있는 항목 중 가장 구체적인(조건+변수가 많은) 항목
 * 2. 상한(cap): 먼저 거는 말은 하루 3번, 두 번 연속 그냥 넘기면 그날은 쉼, 설정에서 끄면 0번
 * 3. once: 같은 순간 + 같은 키(부스 이름)는 그날이나 그 박람회, ever면 이 기기에서 max번까지
 * 4. 벌: 그 항목에서 가장 오래전에 쓴(안 쓴 것 먼저) 벌. 최근 쓴 벌은 자연히 쉰다
 * 기억을 바꾸지 않는다. 실제로 보여 줬으면 recordRomiShown을 부른다.
 */
export function pickRomiLine(moment: RomiMoment, input: RomiPickInput, memory: RomiLineMemory): RomiPick | null {
  const def = ROMI_LINES[moment];
  if (!def) return null;
  const vars = input.vars ?? {};
  const flags = new Set(input.flags ?? []);
  const has = (v: string) => typeof vars[v] === "string" && vars[v].trim() !== "";
  let best: RomiItemDef | null = null;
  for (const it of def.items) {
    if (!it.vars.every(has) || !it.when.every((f) => flags.has(f))) continue;
    if (!best || it.vars.length + it.when.length > best.vars.length + best.when.length) best = it;
  }
  if (!best) return null;
  const item: RomiItemDef = best;

  if (def.cap) {
    const cap = ROMI_CAPS[def.cap];
    if (def.cap === "proactive" && memory.proactiveOff) return null;
    if (cap.perDay !== null && memory.shown.filter((s) => s.cap === def.cap && s.day === input.day).length >= cap.perDay) return null;
    if (cap.restAfterIgnored !== null && memory.ignored.day === input.day && memory.ignored.count >= cap.restAfterIgnored) return null;
  }
  const key = def.once ? def.once.key.map((k) => vars[k] ?? "").join("|") : "";
  if (def.once) {
    const once = def.once;
    const used = memory.shown.filter(
      (s) => s.moment === moment && s.key === key && (once.per === "ever" || (once.per === "day" ? s.day === input.day : s.fair === (input.fair ?? null))),
    ).length;
    if (used >= once.max) return null;
  }

  let line = item.lines[0];
  let oldest = Infinity;
  for (const l of item.lines) {
    let at = -1;
    memory.shown.forEach((s, i) => { if (s.item === item.id && s.line === l.id) at = i; });
    if (at < oldest) { oldest = at; line = l; }
  }
  return {
    moment, item: item.id, line: line.id, place: item.place, cap: def.cap, key,
    text: renderRomiLine(line.text, vars),
    ...(line.body !== undefined ? { body: renderRomiLine(line.body, vars) } : {}),
  };
}

/** 보여 준 뒤 부른다. 새 기억을 돌려준다(받은 기억은 바꾸지 않음). */
export function recordRomiShown(memory: RomiLineMemory, pick: RomiPick, input: RomiPickInput): RomiLineMemory {
  const s: RomiShown = { moment: pick.moment, item: pick.item, line: pick.line, day: input.day, fair: input.fair ?? null, key: pick.key, cap: pick.cap };
  return { ...memory, shown: [...memory.shown, s].slice(-KEEP) };
}

/** 먼저 건 말이 아무 반응 없이 접히거나 닫혔을 때. */
export function recordRomiIgnored(memory: RomiLineMemory, day: string): RomiLineMemory {
  const count = memory.ignored.day === day ? memory.ignored.count + 1 : 1;
  return { ...memory, ignored: { day, count } };
}

/** 먼저 건 말을 눌렀을 때. 연속 무시를 0으로 되돌린다. */
export function recordRomiEngaged(memory: RomiLineMemory, day: string): RomiLineMemory {
  return { ...memory, ignored: { day, count: 0 } };
}

export type RomiMoment = "after-where-now" | "booth-found" | "closing-soon" | "facility-found" | "fair-opened" | "first-open-hearts" | "first-open-no-hearts" | "first-visited" | "hall-change-heart" | "how-was" | "loading" | "login-prompt" | "memo-prompt" | "onboarding-first-picks" | "onboarding-intro" | "onboarding-onsite" | "onboarding-reask" | "onboarding-welcome" | "pill-hint" | "recap-ask" | "return-visit" | "route-on-the-way" | "search-empty" | "sheet-greeting" | "unknown-answer" | "where-found";

export const ROMI_CAPS: Record<RomiCap, { perDay: number | null; restAfterIgnored: number | null }> = {
  "proactive": {
    "perDay": 3,
    "restAfterIgnored": 2
  },
  "m4": {
    "perDay": null,
    "restAfterIgnored": null
  },
  "opening": {
    "perDay": null,
    "restAfterIgnored": null
  }
};

export const ROMI_LINES: Record<RomiMoment, RomiMomentDef> = {
  "after-where-now": {
    "kind": "proactive",
    "cap": "proactive",
    "once": {
      "per": "fair",
      "key": [
        "booth"
      ],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "after-where-now.nearby-heart",
        "when": [
          "userToldNearby",
          "hasHearts"
        ],
        "vars": [
          "booth"
        ],
        "place": "line",
        "lines": [
          {
            "id": "after-where-now.nearby-heart.1",
            "text": "하트 남기신 ‘{booth}’도 가까이 있어요"
          },
          {
            "id": "after-where-now.nearby-heart.2",
            "text": "가까이에 하트 남기신 ‘{booth}’도 있어요"
          },
          {
            "id": "after-where-now.nearby-heart.3",
            "text": "‘{booth}’, 하트 남기신 곳인데 여기서 가까워요"
          }
        ]
      }
    ]
  },
  "booth-found": {
    "kind": "reply",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "booth-found.with-place",
        "when": [],
        "vars": [
          "booth",
          "place"
        ],
        "place": "card",
        "lines": [
          {
            "id": "booth-found.with-place.1",
            "text": "‘{booth}’{은/는} {place}에 있어요"
          },
          {
            "id": "booth-found.with-place.2",
            "text": "‘{booth}’, {place}에 있어요"
          },
          {
            "id": "booth-found.with-place.3",
            "text": "‘{booth}’ 자리는 {place}{이에요/예요}"
          }
        ]
      }
    ]
  },
  "closing-soon": {
    "kind": "proactive",
    "cap": "proactive",
    "once": {
      "per": "day",
      "key": [],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "closing-soon.with-heart",
        "when": [
          "hasHours",
          "hasUnvisitedHearts"
        ],
        "vars": [
          "clock",
          "booth",
          "hall"
        ],
        "place": "line",
        "lines": [
          {
            "id": "closing-soon.with-heart.1",
            "text": "오늘은 {clock}에 닫아요. 하트 남기신 ‘{booth}’, {hall}에 있어요"
          },
          {
            "id": "closing-soon.with-heart.2",
            "text": "{clock}에 문을 닫아요. 하트 남기신 ‘{booth}’{은/는} {hall}{이에요/예요}"
          },
          {
            "id": "closing-soon.with-heart.3",
            "text": "오늘 운영은 {clock}까지예요. 하트 남기신 ‘{booth}’{은/는} {hall}에 있어요"
          }
        ]
      },
      {
        "id": "closing-soon.two-same-hall",
        "when": [
          "hasHours",
          "hasUnvisitedHearts"
        ],
        "vars": [
          "clock",
          "booth1",
          "booth2",
          "hall"
        ],
        "place": "line",
        "lines": [
          {
            "id": "closing-soon.two-same-hall.1",
            "text": "{clock}에 닫아요. 하트 남기신 ‘{booth1}’, ‘{booth2}’ 둘 다 {hall}에 있어요"
          },
          {
            "id": "closing-soon.two-same-hall.2",
            "text": "{clock}에 문을 닫아요. 하트 남기신 ‘{booth1}’{과/와} ‘{booth2}’{은/는} 둘 다 {hall}{이에요/예요}"
          },
          {
            "id": "closing-soon.two-same-hall.3",
            "text": "운영은 {clock}까지예요. 하트 남기신 ‘{booth1}’{과/와} ‘{booth2}’{은/는} {hall}에 있어요"
          }
        ]
      },
      {
        "id": "closing-soon.two-halls",
        "when": [
          "hasHours",
          "hasUnvisitedHearts"
        ],
        "vars": [
          "clock",
          "booth1",
          "hall1",
          "booth2",
          "hall2"
        ],
        "place": "line",
        "lines": [
          {
            "id": "closing-soon.two-halls.1",
            "text": "{clock}에 끝나요. 하트 남기신 ‘{booth1}’{은/는} {hall1}, ‘{booth2}’{은/는} {hall2}에 있어요"
          },
          {
            "id": "closing-soon.two-halls.2",
            "text": "{clock}까지 열어요. 하트 남기신 곳은 {hall1}에 ‘{booth1}’, {hall2}에 ‘{booth2}’{이에요/예요}"
          },
          {
            "id": "closing-soon.two-halls.3",
            "text": "문은 {clock}에 닫아요. 하트 남기신 ‘{booth1}’{은/는} {hall1}, ‘{booth2}’{은/는} {hall2}{이에요/예요}"
          }
        ]
      },
      {
        "id": "closing-soon.many",
        "when": [
          "hasHours",
          "hasUnvisitedHearts",
          "hasManyUnvisitedHearts"
        ],
        "vars": [
          "clock",
          "booth1",
          "booth2",
          "hall"
        ],
        "place": "line",
        "lines": [
          {
            "id": "closing-soon.many.1",
            "text": "{clock}까지 해요. 하트 남기신 곳 중 ‘{booth1}’, ‘{booth2}’{은/는} {hall}에 있어요"
          },
          {
            "id": "closing-soon.many.2",
            "text": "{clock}까지 운영해요. 하트 남기신 곳 가운데 ‘{booth1}’, ‘{booth2}’{은/는} {hall}{이에요/예요}"
          },
          {
            "id": "closing-soon.many.3",
            "text": "{clock}에 마쳐요. 하트 남기신 곳 중 ‘{booth1}’, ‘{booth2}’{이/가} {hall}에 있어요"
          }
        ]
      }
    ]
  },
  "facility-found": {
    "kind": "reply",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "facility-found.with-place",
        "when": [],
        "vars": [
          "facility",
          "place"
        ],
        "place": "card",
        "lines": [
          {
            "id": "facility-found.with-place.1",
            "text": "{facility}{은/는} {place}{이에요/예요}"
          },
          {
            "id": "facility-found.with-place.2",
            "text": "{facility}, {place}에 있어요"
          },
          {
            "id": "facility-found.with-place.3",
            "text": "{facility} 찾았어요. {place}{이에요/예요}"
          }
        ]
      },
      {
        "id": "facility-found.map-only",
        "when": [],
        "vars": [
          "facility"
        ],
        "place": "card",
        "lines": [
          {
            "id": "facility-found.map-only.1",
            "text": "{facility}{을/를} 지도에 표시해 뒀어요"
          },
          {
            "id": "facility-found.map-only.2",
            "text": "{facility} 자리를 지도에 표시해 뒀어요"
          },
          {
            "id": "facility-found.map-only.3",
            "text": "{facility} 위치를 지도에 띄워 뒀어요"
          }
        ]
      }
    ]
  },
  "fair-opened": {
    "kind": "proactive",
    "cap": "opening",
    "once": {
      "per": "fair",
      "key": [],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "fair-opened.hearts",
        "when": [
          "hasHearts"
        ],
        "vars": [],
        "place": "card",
        "lines": [
          {
            "id": "fair-opened.hearts.1",
            "text": "오늘 열렸어요",
            "body": "미리 남기신 하트가 지도에 그대로 있어요."
          },
          {
            "id": "fair-opened.hearts.2",
            "text": "오늘부터 열려요",
            "body": "미리 남기신 하트는 지도에 그대로 있어요."
          },
          {
            "id": "fair-opened.hearts.3",
            "text": "오늘 문을 열었어요",
            "body": "열리기 전에 남기신 하트가 지도에 있어요."
          }
        ]
      }
    ]
  },
  "first-open-hearts": {
    "kind": "proactive",
    "cap": "proactive",
    "once": {
      "per": "day",
      "key": [],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "first-open-hearts.one",
        "when": [
          "hasHearts"
        ],
        "vars": [
          "booth1",
          "hall1"
        ],
        "place": "line",
        "lines": [
          {
            "id": "first-open-hearts.one.1",
            "text": "‘{booth1}’에 하트를 남기셨어요. {hall1}에 있어요"
          },
          {
            "id": "first-open-hearts.one.2",
            "text": "하트 남기신 ‘{booth1}’, {hall1}에 있어요"
          },
          {
            "id": "first-open-hearts.one.3",
            "text": "{hall1}에 가시면 하트 남기신 ‘{booth1}’{이/가} 있어요"
          }
        ]
      },
      {
        "id": "first-open-hearts.two-same-hall",
        "when": [
          "hasHearts"
        ],
        "vars": [
          "booth1",
          "booth2",
          "hall"
        ],
        "place": "line",
        "lines": [
          {
            "id": "first-open-hearts.two-same-hall.1",
            "text": "‘{booth1}’{과/와} ‘{booth2}’에 하트를 남기셨어요. 둘 다 {hall}{이에요/예요}"
          },
          {
            "id": "first-open-hearts.two-same-hall.2",
            "text": "하트 남기신 ‘{booth1}’, ‘{booth2}’, 둘 다 {hall}에 있어요"
          },
          {
            "id": "first-open-hearts.two-same-hall.3",
            "text": "하트 남기신 두 곳이 모두 {hall}에 있어요. ‘{booth1}’{과/와} ‘{booth2}’{이에요/예요}"
          }
        ]
      },
      {
        "id": "first-open-hearts.two-halls",
        "when": [
          "hasHearts"
        ],
        "vars": [
          "booth1",
          "hall1",
          "booth2",
          "hall2"
        ],
        "place": "line",
        "lines": [
          {
            "id": "first-open-hearts.two-halls.1",
            "text": "하트 남기신 ‘{booth1}’{은/는} {hall1}, ‘{booth2}’{은/는} {hall2}에 있어요"
          },
          {
            "id": "first-open-hearts.two-halls.2",
            "text": "하트 남기신 곳이 두 홀에 있어요. ‘{booth1}’{은/는} {hall1}, ‘{booth2}’{은/는} {hall2}{이에요/예요}"
          },
          {
            "id": "first-open-hearts.two-halls.3",
            "text": "{hall1}에 ‘{booth1}’, {hall2}에 ‘{booth2}’, 하트 남기신 곳이 있어요"
          }
        ]
      },
      {
        "id": "first-open-hearts.many",
        "when": [
          "hasHearts"
        ],
        "vars": [
          "booth1",
          "booth2",
          "more"
        ],
        "place": "line",
        "lines": [
          {
            "id": "first-open-hearts.many.1",
            "text": "‘{booth1}’{과/와} ‘{booth2}’ 외 {more}곳에 하트를 남기셨어요"
          },
          {
            "id": "first-open-hearts.many.2",
            "text": "하트 남기신 곳이 ‘{booth1}’, ‘{booth2}’ 외 {more}곳 있어요"
          },
          {
            "id": "first-open-hearts.many.3",
            "text": "‘{booth1}’, ‘{booth2}’ 말고도 {more}곳에 하트가 있어요"
          }
        ]
      }
    ]
  },
  "first-open-no-hearts": {
    "kind": "proactive",
    "cap": "proactive",
    "once": {
      "per": "day",
      "key": [],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "first-open-no-hearts.with-fair",
        "when": [
          "hasFacilities"
        ],
        "vars": [
          "fair"
        ],
        "place": "line",
        "lines": [
          {
            "id": "first-open-no-hearts.with-fair.1",
            "text": "{fair}{이/가} 오늘 열려 있어요. 부스 위치나 화장실은 물어보시면 같이 찾아볼게요"
          },
          {
            "id": "first-open-no-hearts.with-fair.2",
            "text": "{fair}, 오늘 열려 있어요. 찾는 부스가 있으면 이름으로 물어보세요"
          },
          {
            "id": "first-open-no-hearts.with-fair.3",
            "text": "{fair}, 오늘 열려 있어요. 궁금한 곳이 생기면 불러 주세요"
          }
        ]
      },
      {
        "id": "first-open-no-hearts.plain",
        "when": [
          "hasFacilities"
        ],
        "vars": [],
        "place": "line",
        "lines": [
          {
            "id": "first-open-no-hearts.plain.1",
            "text": "오늘 열려 있어요. 부스 위치나 화장실은 물어보시면 같이 찾아볼게요"
          },
          {
            "id": "first-open-no-hearts.plain.2",
            "text": "찾는 부스가 있으면 이름으로 물어보세요. 같이 찾아볼게요"
          },
          {
            "id": "first-open-no-hearts.plain.3",
            "text": "궁금한 곳이 생기면 불러 주세요. 편하게 둘러보셔도 돼요"
          }
        ]
      },
      {
        "id": "first-open-no-hearts.fair-only",
        "when": [],
        "vars": [
          "fair"
        ],
        "place": "line",
        "lines": [
          {
            "id": "first-open-no-hearts.fair-only.1",
            "text": "{fair}{이/가} 오늘 열려 있어요. 부스 위치는 물어보시면 같이 찾아볼게요"
          },
          {
            "id": "first-open-no-hearts.fair-only.2",
            "text": "{fair}, 오늘 열려 있어요. 찾는 부스가 있으면 이름으로 물어보세요"
          },
          {
            "id": "first-open-no-hearts.fair-only.3",
            "text": "{fair}, 오늘 열려 있어요. 궁금한 곳이 생기면 불러 주세요"
          }
        ]
      },
      {
        "id": "first-open-no-hearts.basic",
        "when": [],
        "vars": [],
        "place": "line",
        "lines": [
          {
            "id": "first-open-no-hearts.basic.1",
            "text": "오늘 열려 있어요. 부스 위치는 물어보시면 같이 찾아볼게요"
          },
          {
            "id": "first-open-no-hearts.basic.2",
            "text": "찾는 부스가 있으면 이름으로 물어보세요. 같이 찾아볼게요"
          },
          {
            "id": "first-open-no-hearts.basic.3",
            "text": "궁금한 곳이 생기면 불러 주세요. 편하게 둘러보셔도 돼요"
          }
        ]
      }
    ]
  },
  "first-visited": {
    "kind": "proactive",
    "cap": "proactive",
    "once": {
      "per": "day",
      "key": [],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "first-visited.one",
        "when": [],
        "vars": [
          "booth"
        ],
        "place": "line",
        "lines": [
          {
            "id": "first-visited.one.1",
            "text": "‘{booth}’, 다녀온 곳으로 기억해 둘게요"
          },
          {
            "id": "first-visited.one.2",
            "text": "‘{booth}’, 다녀오신 곳으로 남겨 둘게요"
          },
          {
            "id": "first-visited.one.3",
            "text": "‘{booth}’ 다녀오셨군요. 다녀온 곳에 남겨 둘게요"
          }
        ]
      }
    ]
  },
  "hall-change-heart": {
    "kind": "proactive",
    "cap": "proactive",
    "once": {
      "per": "fair",
      "key": [
        "booth"
      ],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "hall-change-heart.one",
        "when": [
          "hasHearts"
        ],
        "vars": [
          "booth",
          "hall"
        ],
        "place": "line",
        "lines": [
          {
            "id": "hall-change-heart.one.1",
            "text": "하트 남기신 ‘{booth}’, {hall}에 있어요"
          },
          {
            "id": "hall-change-heart.one.2",
            "text": "{hall}에는 하트 남기신 ‘{booth}’{이/가} 있어요"
          },
          {
            "id": "hall-change-heart.one.3",
            "text": "‘{booth}’{은/는} {hall}에 있어요. 하트 남기신 곳이에요"
          }
        ]
      },
      {
        "id": "hall-change-heart.two",
        "when": [
          "hasHearts"
        ],
        "vars": [
          "booth",
          "booth2",
          "hall"
        ],
        "place": "line",
        "lines": [
          {
            "id": "hall-change-heart.two.1",
            "text": "하트 남기신 ‘{booth}’{과/와} ‘{booth2}’{이/가} {hall}에 있어요"
          },
          {
            "id": "hall-change-heart.two.2",
            "text": "{hall}에 하트 남기신 ‘{booth}’, ‘{booth2}’{이/가} 있어요"
          },
          {
            "id": "hall-change-heart.two.3",
            "text": "‘{booth}’, ‘{booth2}’ 둘 다 {hall}에 있어요. 하트 남기신 곳이에요"
          }
        ]
      },
      {
        "id": "hall-change-heart.many",
        "when": [
          "hasHearts"
        ],
        "vars": [
          "booth",
          "booth2",
          "hall",
          "more"
        ],
        "place": "line",
        "lines": [
          {
            "id": "hall-change-heart.many.1",
            "text": "{hall}에 하트 남기신 곳이 있어요. ‘{booth}’, ‘{booth2}’ 외 {more}곳이에요"
          },
          {
            "id": "hall-change-heart.many.2",
            "text": "하트 남기신 ‘{booth}’, ‘{booth2}’ 외 {more}곳이 {hall}에 있어요"
          },
          {
            "id": "hall-change-heart.many.3",
            "text": "{hall}에는 ‘{booth}’, ‘{booth2}’ 말고도 하트 남기신 곳이 {more}곳 더 있어요"
          }
        ]
      }
    ]
  },
  "how-was": {
    "kind": "proactive",
    "cap": "m4",
    "once": {
      "per": "fair",
      "key": [
        "booth"
      ],
      "max": 2
    },
    "labels": {},
    "items": [
      {
        "id": "how-was.one",
        "when": [
          "hasVisits"
        ],
        "vars": [
          "booth"
        ],
        "place": "card",
        "lines": [
          {
            "id": "how-was.one.1",
            "text": "‘{booth}’, 어떠셨어요?"
          },
          {
            "id": "how-was.one.2",
            "text": "‘{booth}’, 다녀오신 곳이에요. 어떠셨어요?"
          },
          {
            "id": "how-was.one.3",
            "text": "‘{booth}’, 다녀와 보니 어떠셨어요?"
          }
        ]
      }
    ]
  },
  "loading": {
    "kind": "status",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "loading.map",
        "when": [],
        "vars": [],
        "place": "pill",
        "lines": [
          {
            "id": "loading.map.1",
            "text": "지도를 불러오고 있어요"
          },
          {
            "id": "loading.map.2",
            "text": "지도를 펼치고 있어요"
          },
          {
            "id": "loading.map.3",
            "text": "배치도를 가져오고 있어요"
          }
        ]
      },
      {
        "id": "loading.home",
        "when": [],
        "vars": [],
        "place": "pill",
        "lines": [
          {
            "id": "loading.home.1",
            "text": "박람회 목록을 불러오고 있어요"
          },
          {
            "id": "loading.home.2",
            "text": "박람회 목록을 모으고 있어요"
          },
          {
            "id": "loading.home.3",
            "text": "박람회 목록을 가져오고 있어요"
          }
        ]
      },
      {
        "id": "loading.booth",
        "when": [],
        "vars": [],
        "place": "pill",
        "lines": [
          {
            "id": "loading.booth.1",
            "text": "부스 정보를 불러오고 있어요"
          },
          {
            "id": "loading.booth.2",
            "text": "부스 소개를 가져오고 있어요"
          },
          {
            "id": "loading.booth.3",
            "text": "부스 정보를 모으고 있어요"
          }
        ]
      }
    ]
  },
  "login-prompt": {
    "kind": "prompt",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "login-prompt.after-heart",
        "when": [],
        "vars": [],
        "place": "toast",
        "lines": [
          {
            "id": "login-prompt.after-heart.1",
            "text": "하트는 이 휴대폰에 남아요.\n로그인하면 계정에도 남아요."
          },
          {
            "id": "login-prompt.after-heart.2",
            "text": "남기신 하트는 이 휴대폰에 있어요.\n로그인하시면 계정에도 같이 남아요."
          },
          {
            "id": "login-prompt.after-heart.3",
            "text": "하트는 지금 이 휴대폰에만 있어요.\n로그인하시면 계정에도 남아요."
          }
        ]
      },
      {
        "id": "login-prompt.sheet",
        "when": [],
        "vars": [],
        "place": "sheet",
        "lines": [
          {
            "id": "login-prompt.sheet.1",
            "text": "로그인하면 남긴 하트가\n계정에도 남아요",
            "body": "로그인하지 않아도 둘러보고 하트를 남길 수 있어요."
          },
          {
            "id": "login-prompt.sheet.2",
            "text": "로그인하시면 하트가\n계정에도 남아요",
            "body": "로그인 없이도 둘러보고 하트를 남기실 수 있어요."
          },
          {
            "id": "login-prompt.sheet.3",
            "text": "하트를 계정에도\n남겨 둘까요?",
            "body": "로그인은 안 하셔도 괜찮아요. 지금처럼 둘러보고 하트도 남기시면 돼요."
          }
        ]
      }
    ]
  },
  "memo-prompt": {
    "kind": "prompt",
    "cap": null,
    "once": null,
    "labels": {
      "undo": "되돌리기",
      "skip": "닫기",
      "save": "남기기"
    },
    "items": [
      {
        "id": "memo-prompt.after-visit",
        "when": [],
        "vars": [],
        "place": "line",
        "lines": [
          {
            "id": "memo-prompt.after-visit.1",
            "text": "어땠는지 한 줄 남겨 보세요"
          },
          {
            "id": "memo-prompt.after-visit.2",
            "text": "기억에 남는 점을 메모해 보세요"
          },
          {
            "id": "memo-prompt.after-visit.3",
            "text": "어땠는지 메모 한 줄 남겨 보세요"
          }
        ]
      }
    ]
  },
  "onboarding-first-picks": {
    "kind": "onboarding",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "onboarding-first-picks.count",
        "when": [],
        "vars": [
          "countWord"
        ],
        "place": "sheet",
        "lines": [
          {
            "id": "onboarding-first-picks.count.1",
            "text": "고르신 사진으로 {countWord} 곳을 골라 봤어요"
          },
          {
            "id": "onboarding-first-picks.count.2",
            "text": "고르신 사진을 보고 {countWord} 곳을 골라 봤어요"
          },
          {
            "id": "onboarding-first-picks.count.3",
            "text": "고르신 사진에 맞춰 {countWord} 곳을 골라 봤어요"
          }
        ]
      }
    ]
  },
  "onboarding-intro": {
    "kind": "onboarding",
    "cap": null,
    "once": null,
    "labels": {
      "hearts": "하트 남기신 곳",
      "visited": "다녀온 곳",
      "memo": "남기신 메모",
      "start": "같이 둘러보기",
      "skip": "건너뛰기"
    },
    "items": [
      {
        "id": "onboarding-intro.companion",
        "when": [],
        "vars": [],
        "place": "sheet",
        "lines": [
          {
            "id": "onboarding-intro.companion.1",
            "text": "안녕하세요, 로미예요",
            "body": "박람회를 같이 다닐게요. 남겨 주시면 기억해 뒀다가 필요할 때 꺼내 드릴게요."
          },
          {
            "id": "onboarding-intro.companion.2",
            "text": "반가워요, 로미예요",
            "body": "같이 박람회를 다닐게요. 남기신 하트와 다녀온 곳, 메모를 기억했다가 필요할 때 알려 드릴게요."
          },
          {
            "id": "onboarding-intro.companion.3",
            "text": "안녕하세요, 같이 다닐 로미예요",
            "body": "남기신 하트와 메모, 다녀온 곳을 기억해 뒀다가 필요할 때 꺼내 드릴게요."
          }
        ]
      }
    ]
  },
  "onboarding-onsite": {
    "kind": "onboarding",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "onboarding-onsite.ask",
        "when": [],
        "vars": [],
        "place": "fullscreen",
        "lines": [
          {
            "id": "onboarding-onsite.ask.1",
            "text": "지금 행사장에 계세요?",
            "body": "고르신 사진의 부스와 같은 분류에서 몇 곳을 이어서 보여 드릴게요."
          },
          {
            "id": "onboarding-onsite.ask.2",
            "text": "지금 행사장이세요?",
            "body": "고르신 사진과 같은 분류의 부스를 몇 곳 이어서 보여 드릴게요."
          },
          {
            "id": "onboarding-onsite.ask.3",
            "text": "행사장에 와 계신가요?",
            "body": "고르신 사진과 같은 분류에서 몇 곳을 골라 보여 드릴게요."
          }
        ]
      }
    ]
  },
  "onboarding-reask": {
    "kind": "onboarding",
    "cap": null,
    "once": {
      "per": "fair",
      "key": [],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "onboarding-reask.ask",
        "when": [],
        "vars": [],
        "place": "card",
        "lines": [
          {
            "id": "onboarding-reask.ask.1",
            "text": "오늘 볼 곳을 같이 골라 볼까요?",
            "body": "사진 두 장만 고르면 돼요. 지도는 그대로 있어요."
          },
          {
            "id": "onboarding-reask.ask.2",
            "text": "볼 곳을 같이 골라 볼까요?",
            "body": "눈길 가는 사진 두 장이면 돼요. 지도는 그대로예요."
          },
          {
            "id": "onboarding-reask.ask.3",
            "text": "사진 두 장으로 볼 곳을 골라 볼까요?",
            "body": "건너뛰셔도 지도는 그대로 둘러보실 수 있어요."
          }
        ]
      }
    ]
  },
  "onboarding-welcome": {
    "kind": "onboarding",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "onboarding-welcome.fair",
        "when": [],
        "vars": [
          "fair"
        ],
        "place": "fullscreen",
        "lines": [
          {
            "id": "onboarding-welcome.fair.1",
            "text": "{fair}에 오셨네요",
            "body": "눈길 가는 사진을 두 장 이상 골라 주세요. 이번 행사에 나오는 부스의 사진이에요."
          },
          {
            "id": "onboarding-welcome.fair.2",
            "text": "{fair}, 같이 둘러봐요",
            "body": "눈길 가는 사진을 두 장 이상 골라 주세요. 모두 이번에 나오는 부스 사진이에요."
          },
          {
            "id": "onboarding-welcome.fair.3",
            "text": "{fair}, 어떤 부스가 나오는지 볼까요?",
            "body": "마음 가는 사진을 두 장 이상 골라 주세요. 이번 행사에 나오는 부스 사진이에요."
          }
        ]
      }
    ]
  },
  "pill-hint": {
    "kind": "onboarding",
    "cap": null,
    "once": {
      "per": "ever",
      "key": [],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "pill-hint.with-facilities",
        "when": [
          "hasFacilities"
        ],
        "vars": [],
        "place": "bubble",
        "lines": [
          {
            "id": "pill-hint.with-facilities.1",
            "text": "궁금한 건 저를 눌러 물어보세요. 부스 위치나 화장실을 같이 찾아요"
          },
          {
            "id": "pill-hint.with-facilities.2",
            "text": "저를 누르시면 부스나 화장실 자리를 같이 찾아요"
          },
          {
            "id": "pill-hint.with-facilities.3",
            "text": "찾는 부스나 화장실이 있으면 저를 눌러 물어보세요"
          }
        ]
      },
      {
        "id": "pill-hint.plain",
        "when": [],
        "vars": [],
        "place": "bubble",
        "lines": [
          {
            "id": "pill-hint.plain.1",
            "text": "부스 위치는 저를 눌러 물어보세요. 같이 찾아요"
          },
          {
            "id": "pill-hint.plain.2",
            "text": "저를 누르시면 찾는 부스를 이름으로 같이 찾아요"
          },
          {
            "id": "pill-hint.plain.3",
            "text": "찾는 부스가 있으면 저를 눌러 이름으로 물어보세요"
          }
        ]
      }
    ]
  },
  "recap-ask": {
    "kind": "reply",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "recap-ask.plain",
        "when": [],
        "vars": [],
        "place": "sheet",
        "lines": [
          {
            "id": "recap-ask.plain.1",
            "text": "오늘 어떠셨어요?"
          },
          {
            "id": "recap-ask.plain.2",
            "text": "오늘 하루 어떠셨어요?"
          },
          {
            "id": "recap-ask.plain.3",
            "text": "오늘 둘러보신 건 어떠셨어요?"
          }
        ]
      },
      {
        "id": "recap-ask.one",
        "when": [
          "hasVisits"
        ],
        "vars": [
          "booth"
        ],
        "place": "sheet",
        "lines": [
          {
            "id": "recap-ask.one.1",
            "text": "오늘 ‘{booth}’에 다녀오셨어요. 어떠셨어요?"
          },
          {
            "id": "recap-ask.one.2",
            "text": "‘{booth}’, 오늘 다녀오신 곳이에요. 하루 어떠셨어요?"
          },
          {
            "id": "recap-ask.one.3",
            "text": "오늘 ‘{booth}’에 다녀오셨네요. 어떠셨어요?"
          }
        ]
      },
      {
        "id": "recap-ask.two",
        "when": [
          "hasVisits"
        ],
        "vars": [
          "booth1",
          "booth2"
        ],
        "place": "sheet",
        "lines": [
          {
            "id": "recap-ask.two.1",
            "text": "오늘 ‘{booth1}’{과/와} ‘{booth2}’에 다녀오셨어요. 어떠셨어요?"
          },
          {
            "id": "recap-ask.two.2",
            "text": "‘{booth1}’, ‘{booth2}’, 오늘 다녀오신 곳이에요. 하루 어떠셨어요?"
          },
          {
            "id": "recap-ask.two.3",
            "text": "오늘은 ‘{booth1}’, ‘{booth2}’에 다녀오셨어요. 어떠셨어요?"
          }
        ]
      },
      {
        "id": "recap-ask.more",
        "when": [
          "hasVisits"
        ],
        "vars": [
          "booth1",
          "booth2",
          "more"
        ],
        "place": "sheet",
        "lines": [
          {
            "id": "recap-ask.more.1",
            "text": "오늘 ‘{booth1}’{과/와} ‘{booth2}’ 외 {more}곳에 다녀오셨어요. 하루 어떠셨어요?"
          },
          {
            "id": "recap-ask.more.2",
            "text": "‘{booth1}’, ‘{booth2}’ 외 {more}곳을 오늘 다녀오셨어요. 어떠셨어요?"
          },
          {
            "id": "recap-ask.more.3",
            "text": "오늘은 ‘{booth1}’, ‘{booth2}’ 말고도 {more}곳에 다녀오셨어요. 어떠셨어요?"
          }
        ]
      }
    ]
  },
  "return-visit": {
    "kind": "proactive",
    "cap": "proactive",
    "once": {
      "per": "day",
      "key": [],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "return-visit.hearts",
        "when": [
          "hasHearts"
        ],
        "vars": [],
        "place": "card",
        "lines": [
          {
            "id": "return-visit.hearts.1",
            "text": "다시 오셨네요, 하트는 그대로 있어요",
            "body": "행사장에 계시면 가까운 부스 이름으로 지금 어디쯤인지 같이 찾아 볼게요."
          },
          {
            "id": "return-visit.hearts.2",
            "text": "다시 오셨네요. 남기신 하트는 지도에 그대로 있어요",
            "body": "지금 어디쯤인지 궁금하시면 가까운 부스 이름을 알려 주세요."
          },
          {
            "id": "return-visit.hearts.3",
            "text": "오늘 다시 오셨네요. 하트 남기신 곳은 지도에 그대로 보여요",
            "body": "가까이 보이는 부스 이름을 알려 주시면 지금 자리를 같이 찾아볼게요."
          }
        ]
      },
      {
        "id": "return-visit.visits",
        "when": [
          "hasVisits"
        ],
        "vars": [],
        "place": "card",
        "lines": [
          {
            "id": "return-visit.visits.1",
            "text": "다시 오셨네요. 지난번 다녀오신 곳은 지도에 그대로 있어요",
            "body": "가까이 보이는 부스 이름을 알려 주시면 지금 자리를 같이 찾아볼게요."
          },
          {
            "id": "return-visit.visits.2",
            "text": "다시 오셨네요. 다녀오신 곳은 지도에 남아 있어요",
            "body": "지금 어디쯤인지 궁금하시면 가까운 부스 이름을 알려 주세요."
          },
          {
            "id": "return-visit.visits.3",
            "text": "지난번 다녀오신 곳, 지도에 그대로 있어요",
            "body": "행사장에 계시면 가까운 부스 이름으로 지금 자리를 같이 찾아볼게요."
          }
        ]
      }
    ]
  },
  "route-on-the-way": {
    "kind": "reply",
    "cap": null,
    "once": {
      "per": "fair",
      "key": [
        "booth"
      ],
      "max": 1
    },
    "labels": {},
    "items": [
      {
        "id": "route-on-the-way.one",
        "when": [
          "hasHearts"
        ],
        "vars": [
          "booth"
        ],
        "place": "card",
        "lines": [
          {
            "id": "route-on-the-way.one.1",
            "text": "가는 길에 하트 남긴 ‘{booth}’도 있어요."
          },
          {
            "id": "route-on-the-way.one.2",
            "text": "가시는 길에 하트 남기신 ‘{booth}’도 있어요."
          },
          {
            "id": "route-on-the-way.one.3",
            "text": "이 길 위에 ‘{booth}’도 있어요. 하트 남기신 곳이에요."
          }
        ]
      }
    ]
  },
  "search-empty": {
    "kind": "status",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "search-empty.with-q",
        "when": [],
        "vars": [
          "q"
        ],
        "place": "card",
        "lines": [
          {
            "id": "search-empty.with-q.1",
            "text": "‘{q}’, 찾은 부스가 없어요",
            "body": "부스 이름이나 브랜드 이름으로 찾을 수 있어요."
          },
          {
            "id": "search-empty.with-q.2",
            "text": "‘{q}’ 검색으로 찾은 부스가 없어요",
            "body": "브랜드 이름으로도 찾아보세요."
          },
          {
            "id": "search-empty.with-q.3",
            "text": "‘{q}’, 이 박람회에서는 못 찾았어요",
            "body": "부스 이름이나 브랜드 이름으로 다시 찾아보세요."
          }
        ]
      }
    ]
  },
  "sheet-greeting": {
    "kind": "reply",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "sheet-greeting.with-left",
        "when": [
          "hasLeft"
        ],
        "vars": [],
        "place": "sheet",
        "lines": [
          {
            "id": "sheet-greeting.with-left.1",
            "text": "무엇을 같이 할까요?",
            "body": "이 박람회에서 남기신 것은 아래에 모아 뒀어요."
          },
          {
            "id": "sheet-greeting.with-left.2",
            "text": "같이 뭘 찾아볼까요?",
            "body": "남기신 것은 아래에 모아 뒀어요."
          },
          {
            "id": "sheet-greeting.with-left.3",
            "text": "어디부터 같이 볼까요?",
            "body": "이 박람회에서 남기신 것은 아래에 있어요."
          }
        ]
      },
      {
        "id": "sheet-greeting.empty",
        "when": [],
        "vars": [],
        "place": "sheet",
        "lines": [
          {
            "id": "sheet-greeting.empty.1",
            "text": "무엇을 같이 할까요?",
            "body": "궁금한 건 물어보시고, 편하게 둘러보셔도 돼요."
          },
          {
            "id": "sheet-greeting.empty.2",
            "text": "같이 뭘 찾아볼까요?",
            "body": "찾는 부스가 있으면 이름으로 물어보세요."
          },
          {
            "id": "sheet-greeting.empty.3",
            "text": "어디부터 같이 볼까요?",
            "body": "물어보셔도 되고, 그냥 둘러보셔도 괜찮아요."
          }
        ]
      }
    ]
  },
  "unknown-answer": {
    "kind": "reply",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "unknown-answer.hours",
        "when": [],
        "vars": [],
        "place": "sheet",
        "lines": [
          {
            "id": "unknown-answer.hours.1",
            "text": "운영 시간은 아직 몰라요.",
            "body": "확인되면 여기에 보여 드려요."
          },
          {
            "id": "unknown-answer.hours.2",
            "text": "운영 시간은 아직 확인하지 못했어요.",
            "body": "확인되면 여기에 보여 드릴게요."
          },
          {
            "id": "unknown-answer.hours.3",
            "text": "몇 시까지인지는 아직 몰라요.",
            "body": "관람 안내가 들어오면 여기에 보여 드려요."
          }
        ]
      },
      {
        "id": "unknown-answer.reentry",
        "when": [
          "hasHours"
        ],
        "vars": [],
        "place": "sheet",
        "lines": [
          {
            "id": "unknown-answer.reentry.1",
            "text": "다시 들어오는 방법은 아직 확인하지 못했어요. 운영 시간은 물어보시면 알려 드릴게요"
          },
          {
            "id": "unknown-answer.reentry.2",
            "text": "다시 들어올 수 있는지는 아직 몰라요. 운영 시간은 알려 드릴 수 있어요"
          },
          {
            "id": "unknown-answer.reentry.3",
            "text": "재입장 안내는 아직 없어요. 대신 운영 시간은 알려 드릴 수 있어요"
          }
        ]
      },
      {
        "id": "unknown-answer.booth-not-found",
        "when": [],
        "vars": [],
        "place": "sheet",
        "lines": [
          {
            "id": "unknown-answer.booth-not-found.1",
            "text": "그 이름의 부스를 찾지 못했어요"
          },
          {
            "id": "unknown-answer.booth-not-found.2",
            "text": "그 이름으로는 부스를 못 찾았어요"
          },
          {
            "id": "unknown-answer.booth-not-found.3",
            "text": "그 이름으로는 부스를 못 찾았어요. 브랜드 이름으로도 찾아보세요"
          }
        ]
      },
      {
        "id": "unknown-answer.facility-missing",
        "when": [],
        "vars": [
          "facility"
        ],
        "place": "sheet",
        "lines": [
          {
            "id": "unknown-answer.facility-missing.1",
            "text": "이 지도에는 {facility} 표시가 없어요"
          },
          {
            "id": "unknown-answer.facility-missing.2",
            "text": "이 배치도에는 {facility} 표시가 없어요"
          },
          {
            "id": "unknown-answer.facility-missing.3",
            "text": "{facility} 위치는 이 지도에 나와 있지 않아요"
          }
        ]
      }
    ]
  },
  "where-found": {
    "kind": "reply",
    "cap": null,
    "once": null,
    "labels": {},
    "items": [
      {
        "id": "where-found.with-place",
        "when": [
          "userToldNearby"
        ],
        "vars": [
          "booth",
          "place"
        ],
        "place": "card",
        "lines": [
          {
            "id": "where-found.with-place.1",
            "text": "‘{booth}’ 근처시군요. {place}{이에요/예요}"
          },
          {
            "id": "where-found.with-place.2",
            "text": "‘{booth}’ 찾았어요. {place}{이에요/예요}"
          },
          {
            "id": "where-found.with-place.3",
            "text": "‘{booth}’, {place}에 있어요. 지도에 표시해 뒀어요"
          }
        ]
      }
    ]
  }
};
