"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bath,
  CalendarDays,
  Coffee,
  DoorOpen,
  Info,
  Minus,
  Plus,
  Package,
  Search,
  Utensils,
  X,
} from "lucide-react";
import { clsx } from "clsx";
import { useRouter } from "next/navigation";
import {
  ExhibitionMap,
  type MapHandle,
  type MapLayerContext,
} from "@/components/map/exhibition-map";
import { MapLayerV2, type RouteOverlay } from "@/components/map-v2/map-layer";
import { RomiSheet } from "@/components/map-v2/romi-sheet";
import { RouteSheet } from "@/components/map-v2/route-sheet";
import { RecapSheet } from "@/components/map-v2/recap-sheet";
import { FeedbackSheet } from "@/components/feedback/feedback-sheet";
import { RomiCard, type RomiCardAction } from "@/components/map-v2/romi-card";
import {
  DatePill,
  EntryCard,
  FirstPickCard,
  FirstPickPreviewSheet,
  MoodSheet,
  RomiIntroSheet,
  StepBars,
} from "@/components/map-v2/entry-cards";
import { entryCopy, monthDayKo } from "@/lib/copy/map-entry";
import {
  entryStep,
  firstPicks as computeFirstPicks,
  moodPool,
  MOOD_PHOTO_COUNT,
  morePicks as computeMorePicks,
  readFairState,
  readPicksOnMap,
  saveFirstPicksResume,
  takeFirstPicksResume,
  writePicksOnMap,
  updateFairState,
  type FairEntryStep,
  type FairOnboardingState,
  type FirstPick,
} from "@/lib/onboarding/fair-entry";
import { brightOnly } from "@/lib/map/ended-map";
import {
  daysAfterEnd,
  readRateState,
  swipeDeck,
  visitedHere,
  type RateState,
  updateRateState,
} from "@/lib/rating/ui29";
import {
  HeartPickScreen,
  PickOneScreen,
  SwipeDeckScreen,
  type RateItem,
} from "@/components/map-v2/rate-ui29";
import {
  heartedOnTheWay,
  nextStop,
  routePath,
  routePathTo,
  type RouteBooth,
} from "@/lib/route/guide";
import { facilityAnswer, type FacilitySpot } from "@/lib/route/facility-answer";
import { facilitySpots, type FacilityCardSpot } from "@/lib/route/facility-spots";
import { FacilityCard } from "@/components/map-v2/facility-card";
import type { RoutePt } from "@/lib/aisle-route";
import { exhibitionStatus } from "@/lib/exhibition/status";
import { todayISO } from "@/lib/exhibition/current";
import { useAuthStore } from "@/lib/stores/auth";
import { getShownRecords, useBoothBrandLinks, useShownRecords } from "@/lib/stores/booth-brands";
import type { BoothBrandLink } from "@/lib/brands/guest-hearts";
import { BoothCardV2 } from "@/components/map-v2/booth-card";
import { HallSwitch } from "@/components/map-v2/hall-switch";
import { MapCompass } from "@/components/map-v2/map-compass";
import { isCardResult, searchMapBooths } from "@/components/map-v2/map-search";
import { RomiPill, SearchEmptyLine, VisitRecordCard } from "@/components/map-v2/romi-line";
import {
  clockKo,
  romiEngaged,
  romiIgnored,
  romiPick,
  romiItemVars,
  romiShown,
  splitRomiLine,
  type RomiPick,
  type RomiPickInput,
} from "@/lib/romi/memory";
import { dayOf } from "@/lib/exhibition/visitor-info";
import { ROMI_LINES } from "@/lib/romi/romi-lines.generated";
import { BackButton } from "@/components/v2/back-button";
import { FLOORPLANS, VENUE_OF } from "@/lib/floorplans";
import { boothHallLabel, hallForBooth } from "@/lib/floorplan/hall-of";
import { boothPreviewOf, useBoothPreviewStore } from "@/lib/stores/booth-preview";
import { previewMovesCamera } from "@/components/map-v2/preview-focus";
import { boothFocusBox } from "@/components/map/booth-focus";
import {
  isHearted,
  isVisited,
  pushNote,
  useVisitStore,
  type BoothRecord,
} from "@/lib/stores/visit";
import { TodaySheet, isToday } from "@/components/map-v2/today-sheet";
import { restoreRecord, saveMemo } from "@/components/booth-v2/booth-actions";
import { TopSnackbar, type SnackbarState } from "@/components/v2/snackbar";
import { useHydrated } from "@/lib/hooks/use-hydrated";
import { AMENITIES, label, romi, system, type AmenityId } from "@/lib/copy/v1";
import { SCREEN, track } from "@/lib/analytics/app-track";
import { trackUiClick } from "@/lib/analytics/ui-controls";
import { V2_PX } from "@/styles/v2/lengths.generated";
import type { BoothListItem, ExhibitionDetail } from "@/lib/types";

const AMENITY_ICON: Record<AmenityId, typeof Bath> = {
  toilet: Bath,
  restaurant: Utensils,
  cafe: Coffee,
  entrance: DoorOpen,
  storage: Package,
  info: Info,
};

/**
 * UI 3-01 박람회 지도(Figma 2994:1007), 3-02 부스 고른 지도, 3-04~3-06 찾기.
 *
 * 박람회를 고르면 바로 이 화면이다(지도 먼저, 브랜드 규칙 §4). 위에서 아래로:
 * 찾기 줄 → 편의시설 칩 → (오른쪽) 홀 버튼 → 지도 → 아래 로미 줄 또는 부스 카드.
 * 웹에서 다른 점:
 * - 찾기 줄 왼쪽에 뒤로 버튼(iOS는 탭바로 돌아가지만 웹은 박람회 홈으로 돌아갈 길이 필요하다).
 * - 넓은 화면(md 이상)은 손가락 확대가 없어 확대, 축소 버튼을 오른쪽 아래에 둔다.
 *   카드는 왼쪽 아래 고정 폭으로 띄워 지도를 덜 가린다.
 * - 동선 추천, 관심 밀도는 없다. 길 안내(UI 9)는 원할 때만: 부스 카드 "길 안내"나 로미 시트 칩에서 시작한다.
 * - 아래 로미 알약을 누르면 로미 시트(UI 7)가 올라온다. 맨 아래 "오늘은 여기까지 할게요"가 회고(UI 12) 입구다.
 *
 * 박람회 첫 진입(UI 1, iOS FairOnboarding과 같은 규칙, lib/onboarding/fair-entry.ts):
 * - 처음 열면 지도 위로 사진 고르기 시트(1-02) → 지금 행사장에 계세요(1-04) → 고르신 사진으로 세 곳(1-05, 1-06).
 *   옛 전체 화면 온보딩(지도를 가리던 대화형)은 지웠다. 지도가 늘 먼저 보인다(§4).
 * - 다른 날 다시 열면 하트가 있으면 1-09, 사진을 건너뛰셨으면 한 번만 1-10.
 * 열리기 전(UI 10): 찾기 줄 아래 "12월 11일에 열려요" 알약, 로미 알약 "아직 열리기 전이에요, 미리 둘러봐요",
 *   부스 카드에 다녀왔어요 알약 없음(10-02), 로미 시트 설명 줄이 여는 날(10-03).
 * 끝난 박람회(UI 11): "11월 9일에 끝났어요" 알약, 남기신 곳만 밝게(F-B, 없으면 F-A), 다녀오신 곳 평가는 UI 29(E3, E6)가 맡는다.
 * 평가 경험(UI 29, 2026-12-13 Ted): 여는 날 회고("오늘은 여기까지") 뒤 E5 "하나만 꼽는다면요?", 끝난 박람회 지도에서
 *   E3 넘기며 고르기, E3가 끝났거나 넘길 곳이 없으면 E6 알림 없는 판(하트 남기기). 끝난 지도의 M4(11-05 한 곳씩, 11-06 고마워요)는 12-13 Ted 결정으로 지웠다. 그 자리는 E3와 E6만 남는다.
 *   지도는 움직이지 않는다(묻는 화면은 지도 위를 덮을 뿐 카메라를 건드리지 않는다).
 */

/** UI 28 지도 아래 로미 한 줄 하나. line은 먼저 거는 한 줄(28-01, 28-05), record는 첫 다녀왔어요 뒤 기록 창(28-04 B). */
type RomiSay =
  | {
      kind: "line";
      key: number;
      pick: RomiPick;
      input: RomiPickInput;
      action?: RomiCardAction;
      touched: boolean;
    }
  | {
      kind: "record";
      key: number;
      pick: RomiPick;
      input: RomiPickInput;
      boothId: string;
      name: string;
      before: BoothRecord | undefined;
      memo: string;
      /** 기록 칸 자리 글(로미 말 라이브러리 memo-prompt). */
      prompt: string;
      touched: boolean;
    };

type RomiSayDraft = RomiSay extends infer T ? (T extends RomiSay ? Omit<T, "key"> : never) : never;

/** UI 9 길 안내 한 번. 메모리에만 있다(추적 없음, iOS RouteSession과 같은 단계). */
interface RouteSession {
  step: "pickTarget" | "askStart" | "drawn" | "direct" | "waiting" | "next";
  targetId?: string;
  /** 들렀다 가는 중이면 원래 가려던 곳. */
  finalId?: string;
  /** 출발 부스. 없고 drawn이면 출입구에서. */
  startId?: string;
  path: RoutePt[];
  onTheWayId?: string;
  nextId?: string;
  source: string;
  attempt: number;
  /** 7-05 편의시설 "같이 가요". 목적지가 부스가 아니라 그 편의시설 자리다(iOS `RouteFacility`). */
  facility?: { title: string } & FacilitySpot;
}
export function FairMapScreen({
  detail,
  booths,
  boothBrands = {},
  initialFocusId,
  initialRoute,
  initialRomi,
}: {
  detail: ExhibitionDetail;
  booths: BoothListItem[];
  /** 부스 → 대표 브랜드(lib/booth/brand-ids.ts boothBrandLinks). 지난 박람회에서 하트 남긴 브랜드의 부스를 같은 하트로 칠한다. */
  boothBrands?: Record<string, BoothBrandLink>;
  initialFocusId?: string;
  /** 부스 상세 "길 안내"(4-02)로 왔으면 그 부스(initialFocusId)로 길 안내(UI 9)를 바로 시작한다. */
  initialRoute?: boolean;
  /** 부스 목록 8-04 "답 바꾸기"로 왔으면 로미 시트를 1-07로 연다. */
  initialRomi?: "known";
}) {
  const slug = detail.exhibition.slug;
  const floorplan = FLOORPLANS[slug];
  // 길 안내 선의 미터 기준(도착 면 2m, 통로 가운데 6m). 장소 위에 합성한 도면만 있다(API `scale`과 같은 값).
  const unitsPerMeter = VENUE_OF[slug]?.unitsPerMeter;
  const router = useRouter();
  const mapRef = useRef<MapHandle>(null);
  const hydrated = useHydrated();
  // 화면의 하트 칠은 부스 하트 또는 하트 남긴 브랜드(2026-12-16, lib/stores/booth-brands.ts). 지도 표식, 카드, 로미 시트,
  // 길 안내, 하트 수 세기가 모두 이 기록을 읽는다. 브랜드 하트로 칠한 부스에 부스 하트 줄을 쓰지는 않는다.
  useBoothBrandLinks(
    booths.map((b) => b.id),
    boothBrands,
  );
  const records = useShownRecords();
  const [selectedId, setSelectedId] = useState<string | null>(
    initialFocusId ?? null,
  );
  const [query, setQuery] = useState("");
  const [amenity, setAmenity] = useState<AmenityId | null>(null);
  const [hall, setHall] = useState<string | null>(null);
  // 지도 위에 떠 있는 위(찾기 줄, 칩, 홀 버튼)와 아래(로미 줄, 카드)가 가리는 높이.
  // 지도는 그 사이 띠에 맞춰 들어온다(iOS 안전 영역과 같은 뜻). 지도 그림 자체는 화면 전체에 그린다.
  const rootRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [insets, setInsets] = useState({ top: 0, bottom: 0 });
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const gap = V2_PX["spacing-x2"];
    const measure = () => {
      const r = root.getBoundingClientRect();
      const t = topRef.current?.getBoundingClientRect();
      const b = bottomRef.current?.getBoundingClientRect();
      const next = {
        top: t ? Math.round(t.bottom - r.top + gap) : 0,
        bottom: b && b.height > 0 ? Math.round(r.bottom - b.top + gap) : 0,
      };
      setInsets((p) =>
        p.top === next.top && p.bottom === next.bottom ? p : next,
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [root, topRef.current, bottomRef.current])
      if (el) ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hallNameById = useMemo(
    () => new Map(detail.halls.map((h) => [h.id, h.name])),
    [detail.halls],
  );
  // 부스의 홀 칸: 배치도가 있으면 부스 칸이 들어 있는 배치도 홀 이름(지도와 같은 말),
  // 없으면 부스 데이터의 홀 이름. 둘 다 홀 칩처럼 짧게("A홀", iOS hallName(of:)와 같음).
  const hallOf = (b: BoothListItem): string | undefined =>
    boothHallLabel(floorplan, b.code, hallNameById.get(b.hallId));
  const catById = useMemo(
    () => new Map(detail.categories.map((c) => [c.id, c])),
    [detail.categories],
  );
  const hallNames = useMemo(
    () =>
      floorplan
        ? floorplan.halls.map((h) => h.name)
        : detail.halls.map((h) => h.name),
    [floorplan, detail.halls],
  );

  const heartIds = useMemo(() => {
    if (!hydrated) return new Set<string>();
    return new Set(
      Object.entries(records)
        .filter(([, r]) => isHearted(r))
        .map(([id]) => id),
    );
  }, [records, hydrated]);

  // 6-04 오늘 다녀온 곳: 이 박람회에서 오늘 다녀온 부스가 있을 때만 입구를 보인다.
  const [todayOpen, setTodayOpen] = useState(false);
  // UI 7 로미 시트, 12 회고, 9 길 안내, 7-05 장소 답(지금 어디, 편의시설)
  // 의견 보내기(2026-12-08): 로미 시트 "불편한 점 말하기"(feedback-romi), 회고 끝 한 줄(feedback-recap)
  const [sheet, setSheet] = useState<"romi" | "recap" | "feedback-romi" | "feedback-recap" | null>(null);
  const [route, setRoute] = useState<RouteSession | null>(null);
  const [arrivedId, setArrivedId] = useState<string | null>(null);
  // 7-05 지도 위 로미 줄 답. 편의시설 답이면 "같이 가요" 목적지(facility)를 같이 든다.
  // 27-08 A 편의시설 칩 카드: 켤 때 한 번 잰 가까운 순 목록과 지금 보이는 곳.
  const [facility, setFacility] = useState<{
    spots: FacilityCardSpot[];
    index: number;
  } | null>(null);
  const [answer, setAnswer] = useState<{
    title: string;
    sub?: string;
    boothId?: string;
    /** 28-01d 지금 어디 답 뒤 덧붙이는 한 줄의 길(근처 하트). 있으면 그 단추와 닫기만(iOS `nearbyHeartId`). */
    action?: RomiCardAction;
    facility?: { title: string } & FacilitySpot;
    /** 이 답이 떠 있는 동안 엔진이 답 상자를 새 띠에 다시 맞추는 열쇠(`keepWhile`). 지도를 옮긴 답에만. */
    keepKey?: string;
  } | null>(null);
  // 답마다 새 열쇠(같은 시설을 다시 물어도 새 답으로 본다).
  const answerSeq = useRef(0);
  const signedIn = useAuthStore((s) => !!s.user);
  const today = useMemo(() => todayISO(), []);
  const phase = useMemo(
    () => exhibitionStatus(detail.exhibition, today),
    [detail.exhibition, today],
  );
  const isOpenDay = phase === "ongoing";
  const isPrefair = phase === "upcoming";
  const isEnded = phase === "ended";
  const canRoute = isOpenDay && !!floorplan;
  const routeOnArrival = !!initialRoute && !!initialFocusId && canRoute;
  // 지도 위 토스트(2026-11-27 Ted 아래를 비움 → 12-12 Ted "최상단에 검색창 가려도 되니까"): 이 화면의 확인 알림은
  // 모두 화면 맨 위, 안전 영역 바로 아래 한 자리(TopSnackbar)에 뜬다. 부스 카드(6-03 다녀왔어요 켠 뒤, 6-06 끈 뒤,
  // 5-08 하트 뺀 뒤)와 오늘 다녀온 곳 시트(6-06)가 같은 자리를 쓴다. 한 번에 하나(섹션 33), 새 알림은 앞 알림을 바꾼다.
  const [toast, setToast] = useState<SnackbarState | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const showToast = useCallback(
    (x: Omit<SnackbarState, "key">) => setToast({ ...x, key: Date.now() }),
    [],
  );

  // UI 28 먼저 거는 한 줄(12-13 Ted). 지도 아래 알약 자리가 늘어난 로미 줄이다. 6초 뒤 알약으로 접히고,
  // 접힌 말은 로미 시트 맨 위 "방금 한 말"(28-03b)에 남는다. 쉬는 규칙(하루 3번, 두 번 그냥 넘기면 그날 그만,
  // 설정 끄기)은 로미 말 라이브러리 고르는 함수가 지킨다(lib/romi/memory.ts).
  const [say, setSay] = useState<RomiSay | null>(null);
  const [lastSaid, setLastSaid] = useState<{ text: string; action?: RomiCardAction } | null>(null);
  // 28-02 H-A 알약 위 말풍선(처음 한 번).
  const [pillHint, setPillHint] = useState<string | null>(null);
  // 28-01a 그날 처음 지도 열기를 말할 차례인지(첫 진입 결정 뒤 한 번).
  const [firstOpenDue, setFirstOpenDue] = useState(false);
  const showSay = useCallback((x: RomiSayDraft) => {
    setSay({ ...x, key: Date.now() } as RomiSay);
  }, []);

  // UI 1 첫 진입. 상태는 이 브라우저 `roam.fair.<slug>`(iOS와 같은 키).
  const moodAll = useMemo(() => moodPool(booths), [booths]);
  const moodList = useMemo(() => moodAll.slice(0, MOOD_PHOTO_COUNT), [moodAll]);
  const [fairState, setFairState] = useState<FairOnboardingState | null>(null);
  const [entry, setEntry] = useState<FairEntryStep>("none");
  const [moodOpen, setMoodOpen] = useState(false);
  const [introOpen, setIntroOpen] = useState(false);
  const [onsiteAsk, setOnsiteAsk] = useState(false);
  const [picks, setPicks] = useState<FirstPick[]>([]);
  const [pickIndex, setPickIndex] = useState(0);
  const [pickHead, setPickHead] = useState("");
  // UI 24 Q2A-2 고른 곳 미리보기 시트가 열렸는지.
  const [pickPreview, setPickPreview] = useState(false);
  // 미리보기 시트의 높이. 열려 있는 동안 지도 아래 띠를 시트 위까지로 줄여 고른 칸이 시트에 가리지 않게 한다(Figma 24-Q2A-2, iOS focusPickAbovePreview).
  const [pickPreviewH, setPickPreviewH] = useState<number | null>(null);
  const mapInsets = useMemo(
    () =>
      pickPreview && pickPreviewH
        ? {
            top: insets.top,
            bottom: Math.max(insets.bottom, pickPreviewH + V2_PX["spacing-x2"]),
          }
        : insets,
    [insets, pickPreview, pickPreviewH],
  );
  // 상세에서 뒤로 와 되살린 미리보기의 칸. 이 칸인 동안 시트가 열려도 지도를 옮기지 않는다(보던 그대로, 11-27 Ted).
  const heldPreviewId = useRef<string | null>(null);
  const [romiPage, setRomiPage] = useState<"main" | "where" | "known">("main");
  // UI 8-06 "제가 고른 곳은 목록에 담아 뒀어요" 줄, 8-07 고른 곳을 지도에 켰는지(오늘만, K-C).
  const [picksLine, setPicksLine] = useState(false);
  const [picksOn, setPicksOn] = useState(false);
  // UI 29 E5(당일 꼽기)와 E3(나중 넘기기). 저장은 verdict와 memo뿐, 이 브라우저에는 넘긴 곳과 꼽았는지만(lib/rating/ui29.ts).
  const [rateState, setRateState] = useState<RateState>({ passed: [], pickedId: null, heartAsked: false });
  const [pickOne, setPickOne] = useState<
    | { step: "card" | "screen" }
    | { step: "done"; name: string; withMemo: boolean }
    | null
  >(null);
  const [swipe, setSwipe] = useState<
    { step: "screen"; items: RateItem[] } | { step: "done"; count: number } | null
  >(null);
  const [swipeLater, setSwipeLater] = useState(false);
  // E6 알림 없는 판(29-06 E6-1n~3n). E3가 끝났거나 넘길 곳이 없으면 이어서 묻는다(iOS와 같은 자리).
  const [heartFlow, setHeartFlow] = useState<
    { step: "screen"; items: RateItem[] } | { step: "done"; count: number } | null
  >(null);
  const decided = useRef(false);
  // 8-04 로미가 고른 곳: 고르신 사진의 부스와 같은 분류(확인된 이유만). 하트 남긴 곳과 "이건 아니에요"는 뺀다.
  const morePicks = useMemo(
    () =>
      fairState && !isEnded
        ? computeMorePicks(
            fairState.moodBoothIds,
            booths,
            (id) => catById.get(id)?.name,
            heartIds,
            new Set(fairState.notThis),
          )
        : [],
    [fairState, isEnded, booths, catById, heartIds],
  );
  const pickReasonOf = useMemo(
    () => new Map(morePicks.map((p) => [p.boothId, p.reason])),
    [morePicks],
  );
  const todayBooths = useMemo(() => {
    if (!hydrated) return [];
    return booths
      .filter(
        (b) => isVisited(records[b.id]) && isToday(records[b.id]?.visitedAt),
      )
      .sort((a, b) =>
        (records[b.id]?.visitedAt ?? "").localeCompare(
          records[a.id]?.visitedAt ?? "",
        ),
      );
  }, [booths, records, hydrated]);

  const visitedIds = useMemo(() => {
    if (!hydrated) return new Set<string>();
    return new Set(
      Object.entries(records)
        .filter(([, r]) => isVisited(r))
        .map(([id]) => id),
    );
  }, [records, hydrated]);

  // 편의시설 칩은 이 박람회 데이터에 실제로 있는 종류만 띄운다(없는 칩을 그리지 않는다).
  // 두 군데서 모은다: 편의시설 부스 칸(이름으로 가름)과 배치도 표식(화장실, 출입구). 표식은 장소
  // 데이터(venues/*.json)에서 오고 iOS도 이걸로 칩을 띄운다(W3 검토: sif에서 웹만 칩이 없었다).
  const amenityMatches = useMemo(() => {
    const out = new Map<AmenityId, string[]>();
    for (const a of AMENITIES) {
      const ids = booths
        .filter((b) => b.kind === "facility" && a.match.test(b.name))
        .map((b) => b.id);
      if (ids.length) out.set(a.id, ids);
    }
    return out;
  }, [booths]);
  const amenityPoints = useMemo(() => {
    const out = new Map<AmenityId, { x: number; y: number }[]>();
    if (!floorplan) return out;
    const wc = floorplan.decor.filter((d) => d.type === "wc");
    if (wc.length) out.set("toilet", wc);
    const ents = floorplan.decor.filter((d) => d.type === "entrance");
    const gates = ents.length ? ents : (floorplan.gates ?? []);
    if (gates.length) out.set("entrance", gates);
    return out;
  }, [floorplan]);
  const amenityIds = useMemo(
    () =>
      AMENITIES.filter(
        (a) => amenityMatches.has(a.id) || amenityPoints.has(a.id),
      ),
    [amenityMatches, amenityPoints],
  );

  const q = query.trim().toLowerCase();
  // 시설 칸도 찾는다(iOS FairMapModel.search). 부스 수(booth_count)에는 시설을 세지 않는다.
  const results = useMemo(() => searchMapBooths(booths, q), [booths, q]);
  const boothResultCount = useMemo(
    () => results.filter(isCardResult).length,
    [results],
  );

  // F-B: 끝난 박람회는 남기신 곳만 밝게. 남긴 게 없으면 F-A(전부 보통). 편의시설 칩을 켜면 그쪽이 먼저다.
  const endedBright = useMemo(
    () => (isEnded && hydrated ? brightOnly(booths, records) : null),
    [isEnded, hydrated, booths, records],
  );
  const highlightIds = useMemo(() => {
    if (amenity) return new Set(amenityMatches.get(amenity) ?? []);
    if (endedBright) return endedBright;
    // 8-07: 고른 곳을 켜면 하트와 고른 곳만 밝게, 나머지는 흐리게(37-B).
    if (picksOn) return new Set([...morePicks.map((p) => p.boothId), ...heartIds]);
    return null;
  }, [amenity, amenityMatches, endedBright, picksOn, morePicks, heartIds]);
  const passedSet = useMemo(() => new Set(rateState.passed), [rateState.passed]);
  // E3 넘길 곳(UI 29-03). 끝난 박람회에서 다녀왔고 평가가 없고 전에 넘긴 적 없는 곳.
  const deck = useMemo(
    () => (isEnded && hydrated && !swipeLater ? swipeDeck(booths, records, passedSet) : []),
    [isEnded, hydrated, swipeLater, booths, records, passedSet],
  );
  const rateItem = (b: BoothListItem): RateItem => ({
    id: b.id,
    name: b.name,
    place: label.hallNumber(hallOf(b), b.code) || undefined,
    image: b.images?.find(Boolean),
  });
  // E5 목록: 이 박람회에서 다녀온 곳 전부(평가가 있어도 꼽을 수 있다).
  const visitedList = useMemo(
    () => (hydrated ? visitedHere(booths, records) : []),
    [hydrated, booths, records],
  );

  const selected = selectedId
    ? booths.find((b) => b.id === selectedId)
    : undefined;
  const showCard = selected && selected.kind !== "facility";

  // 한 번만: 화면 보기, 지도 불러오기 결과(서버에서 받아 그렸으니 ok, 캐시 아님).
  useEffect(() => {
    track("screen_view", { screen: SCREEN.map, exhibitionSlug: slug });
    track("map_load_result", {
      screen: SCREEN.map,
      exhibitionSlug: slug,
      props: {
        ok: true,
        ms: Math.round(performance.now()),
        from_cache: false,
        booth_count: booths.length,
        hall_count: hallNames.length,
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // 지도가 뜬 뒤 한 번: 무엇을 먼저 보일지 정하고 이번 열기를 센다(iOS decideEntry).
  useEffect(() => {
    if (!hydrated || decided.current) return;
    decided.current = true;
    const st = readFairState(slug);
    const recs = getShownRecords();
    const heartsHere = booths.filter((b) => isHearted(recs[b.id])).length;
    // 아래 setState는 브라우저 저장소(외부 상태)를 읽은 결과다.
    /* eslint-disable react-hooks/set-state-in-effect */
    // 8-07 오늘 켜 둔 고른 곳을 되살린다(다음 날이면 꺼져 있다).
    if (!isEnded) setPicksOn(readPicksOnMap(slug, today));
    // 8-04 "답 바꾸기"로 왔으면 로미 시트를 1-07로 연다. 새로 고침으로 다시 열지 않게 주소에서 지운다.
    if (initialRomi === "known" && !isEnded) {
      setRomiPage("known");
      setSheet("romi");
      try {
        const u = new URL(window.location.href);
        u.searchParams.delete("romi");
        window.history.replaceState(window.history.state, "", u.pathname + u.search);
      } catch {
        /* 주소를 못 고쳐도 시트는 연다 */
      }
    }
    // UI 24 Q2A-2 미리보기에서 "자세히 보기"로 상세에 갔다가 뒤로 왔으면 같은 시트로(진행 그대로).
    // 지도에서 보기나 길 안내로 왔으면(부스를 짚고 옴) 시트를 다시 열지 않는다. 남긴 진행은 어느 쪽이든 지운다.
    const resume = takeFirstPicksResume(slug);
    if (resume && !initialFocusId && !isEnded) {
      const live = resume.picks.filter((p) => booths.some((b) => b.id === p.boothId));
      const cur = resume.picks[resume.index];
      const at = live.findIndex((p) => p.boothId === cur.boothId);
      if (at >= 0) {
        setFairState(st);
        setPicks(live);
        setPickIndex(at);
        setPickHead(resume.head);
        setPickPreview(true);
        heldPreviewId.current = live[at].boothId;
        return;
      }
    }
    // 상세에서 길 안내를 누르고 왔으면 사진 고르기나 다시 묻기로 가리지 않는다(누른 일이 먼저다).
    // 이번 열기는 세지 않아 다음에 지도를 열면 첫 진입 규칙이 그대로 돈다.
    if (routeOnArrival) {
      setFairState(st);
      return;
    }
    let step: FairEntryStep = isEnded
      ? "none"
      : entryStep(st, { photoCount: moodList.length, heartsHere, today });
    // 1-09는 여는 날부터. 열리기 전은 로미 알약 "아직 열리기 전이에요"로 충분하다(11-17 브랜드 검토).
    if (step === "returnWithHearts" && isPrefair) step = "none";
    const ctx = { exhibitionSlug: slug };
    if (isPrefair) {
      const days = Math.round(
        (Date.parse(`${detail.exhibition.startDate.slice(0, 10)}T00:00:00Z`) -
          Date.parse(`${today}T00:00:00Z`)) /
          86_400_000,
      );
      track("prefair_view", { ...ctx, screen: SCREEN.prefair, props: { days_to_open: days, count: heartsHere } });
    }
    setRateState(readRateState(slug));
    if (isEnded) {
      const anyLeft = brightOnly(booths, recs) !== null;
      track("screen_view", { ...ctx, screen: anyLeft ? SCREEN.endedMap : SCREEN.endedMapEmpty });
      // W-25 끝난 지도 열기(끝난 날부터 며칠 뒤인지).
      track("ended_map_open", {
        ...ctx,
        screen: anyLeft ? SCREEN.endedMap : SCREEN.endedMapEmpty,
        props: { days_after_end: daysAfterEnd(detail.exhibition.endDate, today) },
      });
    }
    const next = updateFairState(slug, (s) => ({
      ...s,
      openCount: s.openCount + 1,
      lastOpenedDay: today,
      reaskShown: s.reaskShown || step === "reask",
    }));
    // 브라우저 저장소(외부 상태)를 읽은 결과로 첫 화면을 정한다.
    setFairState(next);
    setEntry(step);
    if (step === "mood") {
      // OB-A1 로미 소개 장이 1-02 앞에 한 번 선다. "같이 둘러보기"를 누르면 1-02가 열린다(openMood).
      setIntroOpen(true);
    } else if (step === "reask") {
      track("onboarding_reask_shown", { ...ctx, screen: SCREEN.reask });
    } else if (step === "returnWithHearts") {
      track("screen_view", { ...ctx, screen: SCREEN.returnLine, props: { count: heartsHere } });
    }
    // 28-01a, 28-01b 그날 처음 지도 열기(열린 날). 처음 들어온 날은 1-02 맞이가 먼저라 다음 날부터이고(28-01b),
    // 다른 로미 카드(1-09, 1-10)가 떠 있거나 부스를 짚고 왔으면 이 순간은 버린다(28-01f). 하루 한 번은 라이브러리가 센다.
    if (isOpenDay && step === "none" && st.openCount > 0 && !initialFocusId && initialRomi !== "known")
      setFirstOpenDue(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  const startFirstPicks = (st: FairOnboardingState) => {
    const recs = getShownRecords();
    const hearted = new Set(booths.filter((b) => isHearted(recs[b.id])).map((b) => b.id));
    const list = computeFirstPicks(
      st.moodBoothIds,
      booths,
      (id) => catById.get(id)?.name,
      hearted,
      new Set(st.notThis),
    );
    if (!list.length) return;
    setFairState(updateFairState(slug, (s) => ({ ...s, firstPicksShown: true })));
    track("onboarding_first_three_shown", {
      screen: SCREEN.firstPicks,
      exhibitionSlug: slug,
      props: { booth_ids: list.map((p) => p.boothId).join(",") },
    });
    setPicks(list);
    setPickIndex(0);
    setPickHead(entryCopy.firstPicksHead(list.length));
    setSelectedId(null);
    focusIds([list[0].boothId], 2.5);
  };

  const moodPicked = (ids: string[]) => {
    setMoodOpen(false);
    setEntry("none");
    const st = updateFairState(slug, (s) => ({ ...s, moodBoothIds: ids, moodSkipped: false }));
    setFairState(st);
    track("onboarding_mood_pick", {
      screen: SCREEN.moodSheet,
      exhibitionSlug: slug,
      props: { picked_count: ids.length, booth_ids: ids.join(",") },
    });
    if (st.onsiteAsked) startFirstPicks(st);
    else {
      setOnsiteAsk(true);
      track("screen_view", { screen: SCREEN.onsiteAsk, exhibitionSlug: slug });
    }
  };

  const openMood = () => {
    setIntroOpen(false);
    setMoodOpen(true);
    track("onboarding_mood_shown", {
      exhibitionSlug: slug,
      screen: SCREEN.moodSheet,
      props: { card_ids: moodList.map((b) => b.id).join(",") },
    });
  };
  const moodSkipped = () => {
    setIntroOpen(false);
    setMoodOpen(false);
    setEntry("none");
    setFairState(updateFairState(slug, (s) => ({ ...s, moodSkipped: true })));
    track("onboarding_mood_skip", { screen: SCREEN.moodSheet, exhibitionSlug: slug });
  };

  /** 1-04 답. null은 "나중에 할게요". */
  const answerOnsite = (here: boolean | null) => {
    setOnsiteAsk(false);
    const st = updateFairState(slug, (s) => ({
      ...s,
      onsiteAsked: true,
      ...(here === null ? {} : { onSite: here }),
    }));
    setFairState(st);
    track("onsite_question_answer", {
      screen: SCREEN.onsiteAsk,
      exhibitionSlug: slug,
      props: { answer: here === null ? "later" : here ? "onsite" : "planning" },
    });
    startFirstPicks(st);
  };

  /** 1-05 세 곳이 끝나면 고른 곳이 더 있을 때 8-06 줄을 한 번(iOS firstPicksEnded). */
  const firstPicksEnded = () => {
    const st = readFairState(slug);
    const recs = getShownRecords();
    const hearted = new Set(booths.filter((b) => isHearted(recs[b.id])).map((b) => b.id));
    const more = computeMorePicks(
      st.moodBoothIds,
      booths,
      (id) => catById.get(id)?.name,
      hearted,
      new Set(st.notThis),
    );
    if (!more.length) return;
    setPicksLine(true);
    track("romi_pick_shown", {
      screen: SCREEN.picksLine,
      exhibitionSlug: slug,
      props: { count: more.length, from: "map_line" },
    });
  };

  /** 8-06 지도에 켜기, 8-07 끄기. 오늘만 켜 둔다. */
  const setPicksOnMap = (on: boolean) => {
    setPicksOn(on);
    setPicksLine(false);
    writePicksOnMap(slug, on, today);
    track("romi_pick_map_toggle", {
      screen: on ? SCREEN.picksLine : SCREEN.picksOnMap,
      exhibitionSlug: slug,
      props: { on },
    });
  };

  /** 8-06, 8-07 "목록으로 보기": 8-04가 맨 위에 있는 부스 목록. */
  const openPicksList = () => {
    setPicksLine(false);
    router.push(`/exhibitions/${slug}/booths`);
  };

  const currentPick = picks[pickIndex];
  /** 1-05 "하트 남기기", "이건 아니에요", "나중에 할게요". 앞의 둘은 다음 곳으로(1-06 머리 줄이 방금 남긴 하트를 말한다).
   *  "나중에 할게요"는 남기는 것 없이 카드를 닫고 지도로(iOS firstPickAction("later")와 같다). */
  const pickAction = (action: "heart" | "not_this" | "later", from: "card" | "preview" = "card") => {
    if (!currentPick) return;
    // 미리보기 시트에서 하트나 나중에 할게요를 누르면 시트를 닫고 카드 규칙대로 간다(UI 24 Q2A-3).
    setPickPreview(false);
    const b = booths.find((x) => x.id === currentPick.boothId);
    if (action === "heart") {
      if (!isHearted(getShownRecords()[currentPick.boothId])) {
        useVisitStore.getState().setHeart(currentPick.boothId, true);
        void pushNote(currentPick.boothId, { heart: true });
        track("heart_add", {
          screen: SCREEN.firstPicks,
          exhibitionSlug: slug,
          boothId: currentPick.boothId,
          props: { surface: from === "preview" ? "onboarding_preview" : "onboarding" },
        });
      }
      setPickHead(entryCopy.heartLeft(b?.name ?? ""));
    } else if (action === "not_this") {
      // 온보딩 답일 뿐, 부스 평가(패스)가 아니다.
      setFairState(
        updateFairState(slug, (s) => ({ ...s, notThis: [...s.notThis, currentPick.boothId] })),
      );
    }
    track("romi_pick_feedback", {
      screen: SCREEN.firstPicks,
      exhibitionSlug: slug,
      boothId: currentPick.boothId,
      props: { choice: action, index: pickIndex, from },
    });
    if (action === "later") {
      setPicks([]);
      firstPicksEnded();
      return;
    }
    const next = pickIndex + 1;
    if (next >= picks.length) {
      setPicks([]);
      firstPicksEnded();
      return;
    }
    setPickIndex(next);
    // 시트에서 왔으면 지금 띠는 아직 시트 위까지다. 시트가 닫혀 띠가 카드 위로 돌아갈 때 엔진이 다음 곳을 새 띠에 다시 맞추게 둔다.
    const nextId = picks[next].boothId;
    focusIds([nextId], 2.5, [], from === "preview" ? { keepWhileSelected: nextId } : undefined);
  };

  /** UI 29 E5: 회고("오늘은 여기까지")를 닫으면 한 번 묻는다. 다녀온 곳이 2곳 이상일 때만(1곳이면 꼽기가 질문이 안 된다, iOS #322와 같다).
   *  이번 박람회에 이미 꼽았으면 묻지 않는다. */
  const afterRecap = () => {
    setSheet(null);
    if (!isOpenDay || rateState.pickedId || visitedList.length < 2) return;
    setPickOne({ step: "card" });
  };

  // 묻는 카드가 보이면 한 번씩 센다(W-24). 같은 카드가 다시 그려져도 다시 세지 않는다.
  const shownRef = useRef<string | null>(null);
  // E6-1n: 끝난 박람회, E3를 끝까지 넘겼거나 넘길 곳이 없을 때, 다녀온 곳이 있고 이 박람회에서 아직 안 물었으면.
  // 웹은 알림이 없어 로그인 여부와 상관없이 같은 판이다.
  const heartAskOn =
    isEnded && hydrated && !swipeLater && !swipe && !heartFlow && deck.length === 0 &&
    visitedList.length > 0 && !rateState.heartAsked;
  const showingAsk =
    pickOne?.step === "card"
      ? "pick_one"
      : !swipe && deck.length > 0
        ? "swipe"
        : heartAskOn
          ? "heart"
          : null;
  useEffect(() => {
    if (!showingAsk || shownRef.current === showingAsk) return;
    shownRef.current = showingAsk;
    const pick = showingAsk === "pick_one";
    track("rate_prompt_shown", {
      screen: pick ? SCREEN.pickOneCard : showingAsk === "swipe" ? SCREEN.swipeCard : SCREEN.heartCard,
      exhibitionSlug: slug,
      props: {
        surface: pick ? "recap" : "ended_map",
        // iOS E6 mode 이름 "notify"를 그대로 쓴다(웹은 알림 없는 판이지만 같은 자리, 같은 경험).
        mode: showingAsk === "heart" ? "notify" : showingAsk,
        count: showingAsk === "swipe" ? deck.length : visitedList.length,
      },
    });
  }, [showingAsk, slug, visitedList.length, deck.length]);

  const rateLater = (mode: "pick_one" | "swipe" | "notify", index?: number) =>
    track("rate_prompt_later", {
      screen:
        mode === "pick_one"
          ? index === undefined ? SCREEN.pickOneCard : SCREEN.pickOneScreen
          : mode === "swipe"
            ? index === undefined ? SCREEN.swipeCard : SCREEN.swipeScreen
            : index === undefined ? SCREEN.heartCard : SCREEN.heartScreen,
      exhibitionSlug: slug,
      props: {
        surface: mode === "pick_one" ? "recap" : "ended_map",
        mode,
        ...(index === undefined ? {} : { index }),
      },
    });

  /** E6 다 했어요, 나중에 할게요, 뒤로: 이 박람회에서 다시 묻지 않는다(iOS markNotifyAsked). 누른 하트는 그대로. */
  const markHeartAsked = () => setRateState(updateRateState(slug, (st) => ({ ...st, heartAsked: true })));

  const select = (id: string, from: "map" | "search") => {
    setSelectedId(id || null);
    if (id) {
      const b = booths.find((x) => x.id === id);
      if (b && b.kind !== "facility")
        track("booth_card_open", {
          screen: SCREEN.map,
          exhibitionSlug: slug,
          boothId: id,
          props: { from },
        });
    }
  };

  const focusIds = (
    ids: string[],
    context = 0.3,
    points: { x: number; y: number }[] = [],
    opts?: { atFit?: boolean; keepWhileSelected?: string },
  ) => {
    type Box = { x: number; y: number; w: number; h: number };
    const rects: Box[] = [
      ...ids
        .map((id) => booths.find((b) => b.id === id))
        .map((b): Box | undefined =>
          b?.code
            ? floorplan?.booths.find((fb) => fb.code === b.code)
            : undefined,
        )
        .filter((r): r is Box => !!r),
      ...points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })),
    ];
    if (!rects.length) return;
    const x0 = Math.min(...rects.map((r) => r.x - r.w / 2));
    const y0 = Math.min(...rects.map((r) => r.y - r.h / 2));
    const x1 = Math.max(...rects.map((r) => r.x + r.w / 2));
    const y1 = Math.max(...rects.map((r) => r.y + r.h / 2));
    const pad = Math.max(x1 - x0, y1 - y0) * context + 60;
    mapRef.current?.focusRect(
      {
        x: x0 - pad,
        y: y0 - pad,
        w: x1 - x0 + pad * 2,
        h: y1 - y0 + pad * 2,
      },
      opts,
    );
  };

  // 부스 하나로 갈 때(찾기에서 고르기, 지도에서 보기): 그 부스를 띠 가운데 두고 번호가 읽히는 배율로
  // 다가간다(2026-11-28 Ted, iOS focusOnResult와 같은 상자). 예전엔 부스가 있는 홀을 통째로 맞춰서
  // 홀이 하나인 도면에선 지도 전체로 멀어졌다(`docs/decisions/2026-11-28_지도-검색-부스로-다가가기.md`).
  // 카드가 떠서 아래 띠가 높아지면 엔진이 같은 부스를 새 띠에 다시 맞춘다(keepWhileSelected).
  const focusBooth = (id: string, select = true) => {
    const b = booths.find((x) => x.id === id);
    const cell = b?.code
      ? floorplan?.booths.find((fb) => fb.code === b.code)
      : undefined;
    if (!cell) return;
    setHall((h) => hallForBooth(floorplan, b?.code, h));
    mapRef.current?.focusRect(boothFocusBox(cell), {
      cell,
      ...(select ? { keepWhileSelected: id } : {}),
    });
  };

  // UI 24 Q2A-2: 시트 높이를 알면 고른 칸을 시트 위 지도 가운데로 옮긴다(1-05와 같은 여백, iOS focusPickAbovePreview).
  // keepWhileSelected라 시트가 닫혀 띠가 카드 위로 돌아가면 엔진이 같은 칸을 새 띠에 다시 맞춘다.
  // 상세에서 뒤로 와 되살린 시트면 옮기지 않는다(`preview-focus.ts`).
  const previewPickId = pickPreview ? currentPick?.boothId : undefined;
  useEffect(() => {
    // 되살린 칸에서 다음 곳으로 넘어가면 다시 옮긴다(첫 렌더처럼 시트가 아직 안 열렸을 땐 그대로 둔다).
    if (previewPickId && previewPickId !== heldPreviewId.current) heldPreviewId.current = null;
    if (!previewPickId || !previewMovesCamera(previewPickId, pickPreviewH, heldPreviewId.current)) return;
    focusIds([previewPickId], 2.5, [], { keepWhileSelected: previewPickId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewPickId, pickPreviewH]);

  // "지도에서 보기"(4-02)로 들어오면 그 부스를 이웃과 함께 읽히는 배율로 맞춘다.
  useEffect(() => {
    if (!initialFocusId) return;
    // 엔진이 저장된 보기를 되살리고 크기를 잰 뒤에 맞춘다(그 전에 맞추면 되살린 보기가 덮는다).
    const t = setTimeout(() => focusBooth(initialFocusId), 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFocusId]);

  /** 홀 버튼. 사용자가 고른 홀에 하트 남긴 곳이 있으면 로미가 한 줄(28-01c). quiet면 말하지 않는다(28-05b "B홀 보기"). */
  const pickHall = (h: string | null, opts?: { quiet?: boolean }) => {
    setHall(h);
    if (h && !opts?.quiet) speakHallChange(h);
    track("hall_switch", {
      screen: SCREEN.map,
      exhibitionSlug: slug,
      props: { to_all: h === null },
    });
    if (h === null) return mapRef.current?.reset();
    const r = floorplan?.halls.find((x) => x.name === h);
    if (r) mapRef.current?.focusRect(r);
  };

  // ---- UI 9 길 안내(iOS FairMapViewModel+Phase3를 옮김) ----
  const boothById = useMemo(
    () => new Map(booths.map((b) => [b.id, b])),
    [booths],
  );
  const rb = (b: BoothListItem): RouteBooth => ({
    id: b.id,
    code: b.code,
    name: b.name,
  });
  const heartedBooths = useMemo(
    () =>
      booths.filter((b) => b.kind !== "facility" && heartIds.has(b.id)),
    [booths, heartIds],
  );
  const nameOf = (id?: string) => (id ? (boothById.get(id)?.name ?? "") : "");
  const routeCtx = (screen: (typeof SCREEN)[keyof typeof SCREEN]) => ({
    screen,
    exhibitionSlug: slug,
  });

  const startRoute = (boothId: string | null, source: string) => {
    track("route_start", {
      ...routeCtx(SCREEN.map),
      boothId: boothId ?? undefined,
      props: { from: source },
    });
    setSheet(null);
    setAnswer(null);
    setToast(null);
    setArrivedId(null);
    setSelectedId(null);
    setRoute({
      step: boothId ? "askStart" : "pickTarget",
      targetId: boothId ?? undefined,
      path: [],
      source,
      attempt: 0,
    });
  };

  // 4-02 상세 "길 안내"로 왔으면 지도가 뜬 뒤 그 부스로 길 안내를 바로 시작한다(9-02 어디서 출발하는지 묻기부터).
  // 새로 고침으로 다시 시작하지 않게 주소의 route=1은 지운다.
  const routeStarted = useRef(false);
  useEffect(() => {
    if (!routeOnArrival || !hydrated || routeStarted.current || !initialFocusId) return;
    routeStarted.current = true;
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("route");
      window.history.replaceState(window.history.state, "", u.pathname + u.search);
    } catch {
      /* 주소를 못 고쳐도 길 안내는 시작한다 */
    }
    startRoute(initialFocusId, "booth_detail");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeOnArrival, hydrated]);

  /** 9-02 답으로 선을 한 번 그린다. null은 "잘 모르겠어요"(출입구에서). */
  const drawRoute = (r: RouteSession, startId: string | null) => {
    if (r.facility) return drawFacilityRoute(r, startId);
    const target = boothById.get(r.targetId ?? "");
    if (!target || !floorplan) return;
    const from = startId ? boothById.get(startId) : undefined;
    const attempt = r.attempt + 1;
    track("nearby_answer", {
      ...routeCtx(SCREEN.routeNearby),
      boothId: startId ?? undefined,
      props: { result: startId ? "found" : "dont_know", attempt },
    });
    const path = routePath(floorplan, from?.code, target.code, unitsPerMeter) ?? [];
    const exclude = new Set(
      [startId, r.targetId, r.finalId].filter((x): x is string => !!x),
    );
    const stop = heartedOnTheWay(
      floorplan,
      path,
      heartedBooths.map(rb),
      exclude,
    );
    setRoute({
      ...r,
      step: "drawn",
      startId: startId ?? undefined,
      path,
      onTheWayId: stop?.id,
      attempt,
    });
    setSelectedId(null);
    track("route_line_drawn", {
      ...routeCtx(SCREEN.routeDrawn),
      boothId: target.id,
      props: { ok: path.length > 0, count: path.length },
    });
    focusIds([target.id, ...(startId ? [startId] : [])], 0.3, path);
  };

  /**
   * 7-05 편의시설 "같이 가요"(iOS `startFacilityRoute`). 9-02 지금 자리 묻기부터. 사용자가 누른 단추라 이때부터
   * 선을 그리며 지도가 움직인다(11-27: 지도는 사용자가 가라고 할 때만 움직인다).
   */
  // `from`: 로미 답(7-05)은 "romi_facility", 편의시설 칩 카드(27-08 A)는 "facility_card"(iOS와 같은 값).
  const startFacilityRoute = (
    f: { title: string } & FacilitySpot,
    from: "romi_facility" | "facility_card" = "romi_facility",
  ) => {
    track("route_start", {
      ...routeCtx(SCREEN.map),
      boothId: f.boothId,
      props: { from },
    });
    setSheet(null);
    setAnswer(null);
    setAmenity(null);
    setFacility(null);
    setToast(null);
    setArrivedId(null);
    setSelectedId(null);
    setRoute({
      step: "askStart",
      targetId: f.boothId,
      path: [],
      source: from,
      attempt: 0,
      facility: f,
    });
  };

  /** 편의시설로 가는 선. 들렀다 가기는 묻지 않는다(되돌아갈 "원래 곳"이 부스가 아니다, iOS와 같음). */
  const drawFacilityRoute = (r: RouteSession, startId: string | null) => {
    const f = r.facility;
    if (!f || !floorplan) return;
    const from = startId ? boothById.get(startId) : undefined;
    const attempt = r.attempt + 1;
    track("nearby_answer", {
      ...routeCtx(SCREEN.routeNearby),
      boothId: startId ?? undefined,
      props: { result: startId ? "found" : "dont_know", attempt },
    });
    const cellCode = f.boothId ? boothById.get(f.boothId)?.code : undefined;
    const to = (cellCode && floorplan.booths.find((b) => b.code === cellCode)) || {
      x: f.point.x,
      y: f.point.y,
      w: 4,
      h: 4,
    };
    const path = routePathTo(floorplan, from?.code, to, cellCode, unitsPerMeter) ?? [];
    setRoute({ ...r, step: "drawn", startId: startId ?? undefined, path, onTheWayId: undefined, attempt });
    setSelectedId(null);
    track("route_line_drawn", {
      ...routeCtx(SCREEN.routeDrawn),
      boothId: f.boothId,
      props: { ok: path.length > 0, count: path.length },
    });
    focusIds([...(f.boothId ? [f.boothId] : []), ...(startId ? [startId] : [])], 0.3, [...path, f.point]);
  };

  const routeStopBy = () => {
    if (!route?.onTheWayId || !floorplan) return;
    const stop = boothById.get(route.onTheWayId);
    if (!stop) return;
    const from = route.startId ? boothById.get(route.startId) : undefined;
    const path = routePath(floorplan, from?.code, stop.code, unitsPerMeter) ?? [];
    track("route_just_go", {
      ...routeCtx(SCREEN.routeDrawn),
      boothId: stop.id,
      props: { choice: "stop_by" },
    });
    setRoute({
      ...route,
      finalId: route.targetId,
      targetId: stop.id,
      path,
      onTheWayId: undefined,
      step: "waiting",
    });
    focusIds([stop.id, ...(from ? [from.id] : [])], 0.3, path);
  };

  const routeJustGo = () => {
    if (!route) return;
    track("route_just_go", {
      ...routeCtx(SCREEN.routeDrawn),
      boothId: route.targetId,
      props: { choice: "just_go" },
    });
    setRoute({ ...route, onTheWayId: undefined, step: "direct" });
  };

  /** 9-06 도착. 다녀왔어요는 켜지 않는다(도착과 방문 기록은 다른 신호, 브랜드 규칙 §4). */
  const routeArrived = () => {
    // 7-05 편의시설: 부스 카드를 열지 않고 도착 기록(booth_arrive)도 남기지 않는다(iOS와 같음, 12-08 헤더 결정).
    if (route?.facility) {
      setRoute(null);
      return;
    }
    if (!route?.targetId || !floorplan) return;
    const target = boothById.get(route.targetId);
    if (!target) return;
    track("booth_arrive", {
      ...routeCtx(SCREEN.routeArrived),
      boothId: target.id,
      props: { from: route.source },
    });
    setArrivedId(target.id);
    setSelectedId(target.id);
    const pool = heartedBooths.filter((b) => !visitedIds.has(b.id)).map(rb);
    const next = route.finalId ?? nextStop(floorplan, rb(target), pool)?.id;
    setRoute(
      next
        ? {
            ...route,
            step: "next",
            startId: target.id,
            nextId: next,
            finalId: undefined,
            path: [],
            onTheWayId: undefined,
          }
        : null,
    );
  };

  const routeGoNext = () => {
    if (!route?.nextId) return;
    setArrivedId(null);
    drawRoute(
      {
        step: "askStart",
        targetId: route.nextId,
        startId: route.startId,
        path: [],
        source: "next",
        attempt: 0,
      },
      route.startId ?? null,
    );
  };

  const endRoute = () => {
    if (route)
      track("map_control", {
        ...routeCtx(SCREEN.routeDrawn),
        props: { control: "route_end" },
      });
    setRoute(null);
  };

  // 지도 그림 층의 입력은 메모한다 — 렌더마다 새 객체면 부스 층이 홀 바꾸기, 검색어 입력에도 다시 그려진다.
  const answerBoothId = answer?.boothId;
  const routeOverlay: RouteOverlay | null = useMemo(() => {
    if (route && ["drawn", "direct", "waiting"].includes(route.step)) {
      const s = route.startId ? boothById.get(route.startId) : undefined;
      return {
        path: route.path,
        targetId: route.targetId,
        // 출입구에서 그리면 출입구 표식이 이미 있어 이름표를 겹쳐 달지 않는다.
        startLabel: route.path.length && s ? label.startFront(s.name) : undefined,
      };
    }
    if (answerBoothId) return { path: [], targetId: answerBoothId };
    return null;
  }, [route, answerBoothId, boothById]);
  const renderMapLayer = useCallback(
    (ctx: MapLayerContext) => (
      <MapLayerV2
        ctx={ctx}
        heartIds={heartIds}
        visitedIds={visitedIds}
        highlightIds={highlightIds}
        markerOn={amenity === "toilet" || amenity === "entrance" ? amenity : null}
        route={routeOverlay}
      />
    ),
    [heartIds, visitedIds, highlightIds, routeOverlay, amenity],
  );

  const routeCard = (() => {
    if (!route) return null;
    const target = route.facility?.title ?? nameOf(route.targetId);
    const end: RomiCardAction = { label: label.endGuide, onClick: endRoute };
    const other: RomiCardAction = {
      label: label.otherBoothFront,
      onClick: () => setRoute({ ...route, step: "askStart" }),
    };
    const arrived: RomiCardAction = {
      label: label.arrived,
      primary: true,
      onClick: routeArrived,
    };
    switch (route.step) {
      case "drawn": {
        const title = !route.path.length
          ? romi.routeOnlyPlace(target)
          : route.startId
            ? romi.routeDrawn(target)
            : romi.routeFromEntrance(target);
        if (route.onTheWayId)
          return (
            <RomiCard
              title={title}
              sub={romi.routeOnTheWay(nameOf(route.onTheWayId))}
              actions={[
                { label: label.stopBy, primary: true, onClick: routeStopBy },
                { label: label.justGo, onClick: routeJustGo },
              ]}
              trailing={end}
            />
          );
        return (
          <RomiCard
            title={title}
            sub={romi.routeArriveAsk}
            actions={[arrived, other]}
            trailing={end}
          />
        );
      }
      case "direct":
        return (
          <RomiCard
            title={romi.routeDirect(target)}
            sub={romi.routeReaskHint}
            actions={[arrived, other]}
            trailing={end}
          />
        );
      case "waiting":
        return (
          <RomiCard
            title={romi.routeDrawn(target)}
            sub={romi.routeArriveAsk}
            actions={[arrived, other]}
            trailing={end}
          />
        );
      case "next":
        return (
          <RomiCard
            title={romi.routeNextAsk(nameOf(route.nextId))}
            sub={romi.routeNextSkip}
            actions={[
              { label: label.goTogether, primary: true, onClick: routeGoNext },
              { label: label.noThanks, onClick: endRoute },
            ]}
          />
        );
      default:
        return null;
    }
  })();

  /** 다녀왔어요로 알려 주신 지금 자리(방금 도착한 부스 칸). 7-05 답과 27-08 카드가 가까운 곳을 고를 때 쓴다. */
  const knownSpot = () => {
    const arrived = arrivedId ? boothById.get(arrivedId) : undefined;
    const c = arrived?.code
      ? floorplan?.booths.find((b) => b.code === arrived.code)
      : undefined;
    return c ? { x: c.x + c.w / 2, y: c.y + c.h / 2 } : undefined;
  };

  /**
   * UI 27-08 A(12-12 Ted, 25-16 A를 대신함. iOS `toggleAmenity`). 칩을 켜면 칩 테두리가 브랜드 색, 그 시설 표식에
   * 브랜드 테두리, 아래에 가까운 곳 작은 카드(출입구에서 가까운 순, "1 / N"). 같은 칩이나 카드 X로 거둔다.
   * 지도는 움직이지 않는다(11-27). "길 안내"를 눌렀을 때만 선을 그리며 움직인다.
   */
  const toggleFacility = (id: AmenityId) => {
    track("map_control", {
      screen: SCREEN.map,
      exhibitionSlug: slug,
      props: { control: `amenity_${id}`, on: amenity !== id },
    });
    if (amenity === id) return closeFacility();
    setAnswer(null);
    setSelectedId(null);
    setAmenity(id);
    setFacility({
      index: 0,
      spots: floorplan
        ? facilitySpots({
            floorplan,
            booths,
            points: amenityPoints.get(id) ?? [],
            boothIds: amenityMatches.get(id) ?? [],
            entrances: amenityPoints.get("entrance") ?? [],
            hall,
            from: knownSpot(),
            unitsPerMeter: VENUE_OF[slug]?.unitsPerMeter,
          })
        : [],
    });
  };
  const closeFacility = () => {
    setAmenity(null);
    setFacility(null);
  };

  /**
   * 7-05 편의시설 답(Figma 3003:11377, iOS `RomiAsk.facility`). 로미 시트에서 "카페 어디예요?"처럼 물었을 때만.
   * 그 시설 칸과 표식을 밝히고 아래 로미 줄에 자리와 "같이 가요"를 둔다(지도 위 칩은 27-08 A 카드).
   * 물은 건 사용자가 시킨 일이라 지도가 답에 든 자리 전부가 보이게 다가간다(12-12 Ted, iOS `applyAnswer`).
   * 이미 더 가까이 보고 있으면 배율은 두고 가운데만 옮긴다. 홀이 여럿이면 첫 자리의 홀로 넘어간다.
   * 칩 카드(27-08 A)는 그대로 움직이지 않는다. 선은 "같이 가요"를 눌렀을 때만 그린다.
   */
  const answerFacility = (id: AmenityId) => {
    const title = AMENITIES.find((a) => a.id === id)?.title ?? "";
    const from = knownSpot();
    const a = floorplan
      ? facilityAnswer({
          title,
          floorplan,
          booths,
          points: amenityPoints.get(id) ?? [],
          boothIds: amenityMatches.get(id) ?? [],
          hall,
          from,
          copy: { near: romi.facilityNear, count: romi.facilityCount },
        })
      : null;
    setSelectedId(null);
    setFacility(null);
    setAmenity(id);
    if (!a) {
      setAnswer({ title: romi.facilityNear(title) });
      return;
    }
    const keepKey = `facility-${++answerSeq.current}`;
    setAnswer({
      title: a.title,
      sub: a.body,
      facility: { title, ...a.goal },
      keepKey,
    });
    if (floorplan && floorplan.halls.length > 1 && a.hall) setHall(a.hall);
    // 시트가 닫히고 답 줄이 뜨면 아래 띠가 바뀐다. 엔진이 진행 중인 이동의 목표만 바꿔 한 번에 끝낸다(keepWhile).
    mapRef.current?.focusRect(a.focus, { keepCloser: true, keepWhile: keepKey });
  };
  const closeAnswer = () => {
    setAnswer(null);
    setAmenity(null);
  };

  const fairStats = useMemo(() => {
    const here = booths.filter((b) => b.kind !== "facility");
    return {
      visited: here.filter((b) => visitedIds.has(b.id)).length,
      good: here.filter(
        (b) => visitedIds.has(b.id) && records[b.id]?.verdict === "good",
      ).length,
      memos: here.filter((b) => !!records[b.id]?.memo?.trim()).length,
    };
  }, [booths, visitedIds, records]);

  // 28-03a 알약 평소 글은 "로미에게 물어보기"(Q3 B). 지금 홀 이름은 홀 버튼이 보여 준다.
  // 열리기 전(UI 10)은 28에 없어서 10-01 문장을 그대로 둔다.
  const romiLine = isPrefair ? entryCopy.prefairLine : label.askRomi;
  const memoPrompt = ROMI_LINES["memo-prompt"];

  // ---- UI 28 로미가 먼저 거는 한 줄 ----
  // 편의시설(화장실) 정보가 있는 박람회인지. 로미가 화장실을 같이 찾는다고 말할 수 있는지를 가른다.
  const hasFacilities = amenityMatches.has("toilet") || amenityPoints.has("toilet");
  const romiInput = (vars: Record<string, string>, flags: string[] = []): RomiPickInput => ({
    vars,
    flags,
    day: today,
    fair: detail.exhibition.id,
  });
  /** 하트 남긴 곳(안 다녀온 곳 먼저). 이 박람회 부스만. */
  const heartsFirstUnvisited = (list: BoothListItem[]) => [
    ...list.filter((b) => !visitedIds.has(b.id)),
    ...list.filter((b) => visitedIds.has(b.id)),
  ];
  /** 고른 항목이 이 변수를 다 쓰는지. 셋 이상인데 라이브러리에 셋 이상 항목이 없으면 둘만 말하지 않게 한다. */
  const pickUses = (pick: RomiPick | null, moment: string, vars: string[]) => {
    if (!pick) return null;
    const item = romiItemVars(moment, pick.item);
    return vars.every((v) => item.includes(v)) ? pick : null;
  };
  /**
   * 먼저 거는 말을 지금 해도 되는지(28-01f). 부스 카드, 시트, 찾기, 길 안내, 답, 다른 로미 카드, 키보드가 있으면
   * 그 순간은 버린다. 기다렸다 나중에 말하지 않는다.
   */
  const quietNow = () =>
    !!selectedId ||
    !!sheet ||
    !!q ||
    !!route ||
    !!answer ||
    !!say ||
    !!entryNode ||
    moodOpen ||
    introOpen ||
    pickPreview ||
    todayOpen ||
    !isOpenDay ||
    (typeof document !== "undefined" &&
      document.activeElement instanceof HTMLInputElement);
  const speak = (
    pick: RomiPick | null,
    input: RomiPickInput,
    action?: RomiCardAction,
  ) => {
    if (!pick) return;
    romiShown(pick, input);
    setPillHint(null);
    showSay({ kind: "line", pick, input, action, touched: false });
  };
  const focusOn = (ids: string[]) => {
    const one = ids.length === 1 ? booths.find((b) => b.id === ids[0]) : undefined;
    if (one) return focusBooth(one.id, false);
    focusIds(ids, 0.3);
  };
  /**
   * 28-01d "가까이"의 기준(앱 쪽 일, 로미 말 라이브러리 README 미정): 같은 홀이고 도면에서 부스 칸 너비 여섯 개 안.
   * 표준 부스 3m면 18m쯤이다. 배치도가 없으면 거리를 모르니 말하지 않는다.
   */
  const nearbyHeart = (from: BoothListItem): BoothListItem | undefined => {
    const cell = (b: BoothListItem) => (b.code ? floorplan?.booths.find((fb) => fb.code === b.code) : undefined);
    const c0 = cell(from);
    if (!c0) return undefined;
    const recs = getShownRecords();
    const reach = Math.max(c0.w, c0.h) * 6;
    let best: { b: BoothListItem; d: number } | undefined;
    for (const b of booths) {
      if (b.id === from.id || b.kind === "facility" || !isHearted(recs[b.id]) || isVisited(recs[b.id])) continue;
      if (hallOf(b) !== hallOf(from)) continue;
      const c = cell(b);
      if (!c) continue;
      const d = Math.hypot(c.x - c0.x, c.y - c0.y);
      if (d <= reach && (!best || d < best.d)) best = { b, d };
    }
    return best?.b;
  };
  /** 28-01a 그날 처음 지도 열기. 하트가 있으면 이름과 홀, 없으면 박람회 이름과 할 수 있는 일. */
  const speakFirstOpen = () => {
    const hearts = heartsFirstUnvisited(
      booths.filter((b) => b.kind !== "facility" && isHearted(getShownRecords()[b.id])),
    );
    if (!hearts.length) {
      // 화장실을 같이 찾는다는 말은 화장실 정보가 있는 박람회에서만(hasFacilities).
      const input = romiInput({ fair: detail.exhibition.name }, hasFacilities ? ["hasFacilities"] : []);
      return speak(romiPick("first-open-no-hearts", input), input);
    }
    const [a, b] = hearts;
    const ha = hallOf(a) ?? "";
    const hb = b ? (hallOf(b) ?? "") : "";
    const vars: Record<string, string> =
      hearts.length >= 3
        ? { booth1: a.name, booth2: b.name, more: String(hearts.length - 2) }
        : hearts.length === 2
          ? ha && ha === hb
            ? { booth1: a.name, booth2: b.name, hall: ha }
            : { booth1: a.name, hall1: ha, booth2: b.name, hall2: hb }
          : { booth1: a.name, hall1: ha };
    const input = romiInput(vars, ["hasHearts"]);
    const ids = hearts.slice(0, 2).map((x) => x.id);
    speak(romiPick("first-open-hearts", input), input, {
      label: label.showOnMap,
      onClick: () => focusOn(hearts.length >= 3 ? hearts.map((x) => x.id) : ids),
    });
  };
  useEffect(() => {
    if (!firstOpenDue) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFirstOpenDue(false);
    speakFirstOpen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstOpenDue]);
  /** 28-01c 홀을 바꿨는데 그 홀에 하트 남긴 곳이 있을 때만. 셋 이상은 "외 N곳". */
  const speakHallChange = (h: string) => {
    if (quietNow()) return;
    const recs = getShownRecords();
    const here = heartsFirstUnvisited(
      booths.filter((b) => b.kind !== "facility" && isHearted(recs[b.id]) && hallOf(b) === h),
    );
    if (!here.length) return;
    const [a, b] = here;
    const vars: Record<string, string> =
      here.length >= 3
        ? { booth: a.name, booth2: b.name, more: String(here.length - 2), hall: h }
        : here.length === 2
          ? { booth: a.name, booth2: b.name, hall: h }
          : { booth: a.name, hall: h };
    const input = romiInput(vars, ["hasHearts"]);
    const pick = pickUses(romiPick("hall-change-heart", input), "hall-change-heart", Object.keys(vars));
    speak(pick, input, { label: label.showOnMap, onClick: () => focusOn(here.map((x) => x.id)) });
  };
  /** 28-05 마감 한 시간 전 한 번(Q5 A). 하트 남기고 아직 안 다녀온 곳이 있을 때만. 운영 시간을 모르면 말하지 않는다. */
  const speakClosingSoon = (close: string) => {
    if (quietNow()) return;
    const recs = getShownRecords();
    const left = booths.filter(
      (b) => b.kind !== "facility" && isHearted(recs[b.id]) && !isVisited(recs[b.id]),
    );
    if (!left.length) return;
    // 이름은 두 곳까지(셋 이상이어도 "외 N곳"을 붙이지 않는다, 28-05a). 지금 보는 홀에 있는 곳 먼저,
    // 셋 이상이면 같은 홀에 둘 있는 곳을 고른다(라이브러리 many 항목은 두 곳이 한 홀).
    const sorted = [...left.filter((b) => hall && hallOf(b) === hall), ...left.filter((b) => !hall || hallOf(b) !== hall)];
    const clock = clockKo(close);
    const flags = ["hasHours", "hasUnvisitedHearts"];
    let vars: Record<string, string>;
    let named: BoothListItem[];
    if (sorted.length >= 3) {
      flags.push("hasManyUnvisitedHearts");
      const pairHall = sorted.map((b) => hallOf(b)).find((h, i, all) => !!h && all.indexOf(h) !== i);
      const pair = pairHall ? sorted.filter((b) => hallOf(b) === pairHall).slice(0, 2) : [];
      named = pair.length === 2 ? pair : [sorted[0]];
      vars =
        pair.length === 2
          ? { clock, booth1: pair[0].name, booth2: pair[1].name, hall: pairHall ?? "" }
          : { clock, booth: sorted[0].name, hall: hallOf(sorted[0]) ?? "" };
    } else if (sorted.length === 2) {
      named = sorted;
      const [a, b] = sorted;
      const [ha, hb] = [hallOf(a) ?? "", hallOf(b) ?? ""];
      vars =
        ha && ha === hb
          ? { clock, booth1: a.name, booth2: b.name, hall: ha }
          : { clock, booth1: a.name, hall1: ha, booth2: b.name, hall2: hb };
    } else {
      named = sorted;
      vars = { clock, booth: sorted[0].name, hall: hallOf(sorted[0]) ?? "" };
    }
    const input = romiInput(vars, flags);
    const pick = romiPick("closing-soon", input);
    const ha = hallOf(named[0]) ?? "";
    // 다른 홀에 있으면 그 홀을 말하고 "B홀 보기"(28-05b). 두 곳이 다른 홀이면 지도에서 둘을 함께 본다.
    const oneHall = named.every((b) => hallOf(b) === ha);
    const otherHall = oneHall && !!ha && hallNames.length > 1 && ha !== hall;
    speak(
      pick,
      input,
      otherHall
        ? { label: label.hallSee(ha), onClick: () => pickHall(ha, { quiet: true }) }
        : { label: label.showOnMap, onClick: () => focusOn(named.map((b) => b.id)) },
    );
  };
  /** 28-07 그날 첫 다녀왔어요에만 로미 한 줄 + 28-04 B 한 줄 기록 칸. 두 번째부터는 서비스 스낵바만. */
  const visitMarked = (b: BoothListItem, before: BoothRecord | undefined) => {
    const input = romiInput({ booth: b.name });
    const pick = romiPick("first-visited", input);
    const undo = () => {
      restoreRecord(b.id, before);
      track("visit_undo", {
        screen: SCREEN.visitRemembered,
        exhibitionSlug: slug,
        boothId: b.id,
        props: { surface: "card" },
      });
    };
    if (!pick) {
      showToast({ message: system.visitSaved(b.name), actionLabel: label.undo, onAction: undo });
      return;
    }
    romiShown(pick, input);
    setToast(null);
    setPillHint(null);
    // 카드를 내리고 그 자리에 로미 줄(28-07a). 지도는 움직이지 않는다.
    setSelectedId(null);
    const promptInput = romiInput({});
    const prompt = romiPick("memo-prompt", promptInput);
    if (prompt) romiShown(prompt, promptInput);
    showSay({
      kind: "record",
      prompt: prompt?.text ?? "",
      pick,
      input,
      boothId: b.id,
      name: b.name,
      before,
      memo: useVisitStore.getState().records[b.id]?.memo ?? "",
      touched: false,
    });
  };
  /** 로미 줄을 접는다. 반응 없이 접히거나 닫히면 그냥 넘긴 것으로 센다(두 번이면 그날 그만). */
  const foldSay = (how: "timeout" | "close" | "engaged") => {
    if (!say) return;
    if (how === "engaged") romiEngaged(today);
    else romiIgnored(today);
    if (say.kind === "line") {
      const text = say.pick.body ? `${say.pick.text} ${say.pick.body}` : say.pick.text;
      setLastSaid({ text, action: say.action });
    } else setLastSaid({ text: say.pick.text });
    setSay(null);
    // 28-02 H-A: 첫 한 줄이 접힌 뒤 한 번, 알약을 누르면 된다고 알려 준다(이 기기에서 한 번, 라이브러리 once ever).
    const hintInput = romiInput({}, hasFacilities ? ["hasFacilities"] : []);
    const hint = romiPick("pill-hint", hintInput);
    if (hint) {
      romiShown(hint, hintInput);
      setPillHint(hint.text);
    }
  };
  // 6초 뒤 접힘. 기록 칸을 눌러 쓰기 시작했으면 접지 않는다(28-04 B-2).
  const sayKey = say?.key;
  const sayTouched = say?.touched;
  useEffect(() => {
    if (!sayKey || sayTouched) return;
    const t = setTimeout(() => foldSay("timeout"), 6000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sayKey, sayTouched]);
  // 28-02 H-A 말풍선은 어디를 눌러도 사라진다.
  useEffect(() => {
    if (!pillHint) return;
    const off = () => setPillHint(null);
    window.addEventListener("pointerdown", off, { once: true });
    return () => window.removeEventListener("pointerdown", off);
  }, [pillHint]);
  // 28-05 마감 한 시간 전: 그날 닫는 시각을 알 때만 1분마다 본다(하루 한 번은 라이브러리 once가 지킨다).
  const closeAt = isOpenDay ? (dayOf(detail.exhibition.visitorInfo, today)?.close ?? null) : null;
  // 1분마다 부르는 함수가 지금 화면 상태(카드, 시트)를 보도록 최신 것을 둔다.
  const closingRef = useRef(speakClosingSoon);
  useEffect(() => {
    closingRef.current = speakClosingSoon;
  });
  useEffect(() => {
    if (!closeAt || !hydrated) return;
    const toMin = (hhmm: string) => {
      const [h, m] = hhmm.split(":").map(Number);
      return h * 60 + m;
    };
    const check = () => {
      const now = toMin(new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(11, 16));
      const close = toMin(closeAt);
      if (now >= close - 60 && now < close) closingRef.current(closeAt);
    };
    check();
    const t = setInterval(check, 60_000);
    return () => clearInterval(t);
  }, [closeAt, hydrated]);

  // 아래 자리에 오는 로미 카드(첫 진입, 끝난 박람회). 부스 카드, 길 안내, 답이 먼저다.
  const pickBooth = currentPick
    ? booths.find((b) => b.id === currentPick.boothId)
    : undefined;
  const entryNode = pickBooth && currentPick ? (
    <FirstPickCard
      booth={pickBooth}
      code={pickBooth.code}
      reason={currentPick.reason}
      index={pickIndex}
      total={picks.length}
      head={pickHead}
      onHeart={() => pickAction("heart")}
      onNotThis={() => pickAction("not_this")}
      onLater={() => pickAction("later")}
      onPreview={() => {
        // 사용자가 직접 연 시트는 늘 그 칸을 시트 위로 옮긴다.
        heldPreviewId.current = null;
        setPickPreview(true);
        // iOS openPickPreview와 같은 이름, 화면, 속성(index, 0부터).
        track("onboarding_first_pick_preview_open", {
          screen: SCREEN.firstPicks,
          exhibitionSlug: slug,
          boothId: pickBooth.id,
          props: { index: pickIndex },
        });
      }}
    />
  ) : onsiteAsk ? (
    <EntryCard
      top={<StepBars done={2} />}
      topRight={{ label: entryCopy.later, onClick: () => answerOnsite(null) }}
      title={entryCopy.onsiteAsk}
      sub={entryCopy.onsiteBody}
      actions={[
        { label: entryCopy.onsiteHere, onClick: () => answerOnsite(true) },
        { label: entryCopy.onsitePlanning, onClick: () => answerOnsite(false) },
      ]}
    />
  ) : entry === "returnWithHearts" ? (
    <EntryCard
      title={entryCopy.returnHearts}
      sub={entryCopy.returnBody}
      actions={[
        {
          label: entryCopy.whereNow,
          onClick: () => {
            setEntry("none");
            setRomiPage("where");
            track("romi_sheet_open", { screen: SCREEN.returnLine, exhibitionSlug: slug, props: { from: "return_line" } });
            setSheet("romi");
          },
        },
        { label: entryCopy.noThanks, onClick: () => setEntry("none") },
      ]}
    />
  ) : entry === "reask" ? (
    <EntryCard
      title={entryCopy.reaskTitle}
      sub={entryCopy.reaskBody}
      actions={[
        {
          label: entryCopy.pickNow,
          onClick: () => {
            setEntry("none");
            track("onboarding_reask_answer", { screen: SCREEN.reask, exhibitionSlug: slug, props: { answer: "pick" } });
            setMoodOpen(true);
          },
        },
        {
          label: entryCopy.noThanks,
          onClick: () => {
            setEntry("none");
            track("onboarding_reask_answer", { screen: SCREEN.reask, exhibitionSlug: slug, props: { answer: "no" } });
          },
        },
      ]}
    />
  ) : pickOne?.step === "card" ? (
    // UI 29-05 E5-1(당일, 회고 뒤)
    <EntryCard
      title={entryCopy.pickOneAsk}
      sub={entryCopy.pickOneCount(visitedList.length)}
      primary={{
        label: entryCopy.pickOneStart,
        onClick: () => setPickOne({ step: "screen" }),
      }}
      quiet={{
        label: entryCopy.later,
        onClick: () => {
          setPickOne(null);
          rateLater("pick_one");
        },
      }}
    />
  ) : pickOne?.step === "done" ? (
    // UI 29-05 E5-3. 꼽은 곳을 지도에 따로 칠하지 않는다.
    <EntryCard
      title={entryCopy.pickOneDone(pickOne.name)}
      sub={pickOne.withMemo ? entryCopy.pickOneSavedMemo : entryCopy.pickOneSaved}
      topRight={{ label: entryCopy.close, onClick: () => setPickOne(null) }}
    />
  ) : swipe?.step === "done" ? (
    // UI 29-03 E3-3
    <EntryCard
      title={entryCopy.swipeDone(swipe.count)}
      sub={entryCopy.swipeDoneSub}
      topRight={{ label: entryCopy.close, onClick: () => setSwipe(null) }}
    />
  ) : picksOn && morePicks.length > 0 ? (
    // 8-07 고른 곳을 지도에 켰을 때. 끄면 지도엔 다시 하트만.
    <RomiCard
      title={entryCopy.picksOnMap}
      sub={heartIds.size > 0 ? entryCopy.picksOnMapBody : entryCopy.picksOnMapBodyNoHearts}
      actions={[{ label: entryCopy.listView, onClick: openPicksList }]}
      trailing={{ label: entryCopy.turnOff, onClick: () => setPicksOnMap(false) }}
    />
  ) : picksLine ? (
    // 8-06 고른 곳은 목록에만(K-C). 지도엔 하트만 보인다.
    <RomiCard
      title={entryCopy.picksListOnly}
      sub={heartIds.size > 0 ? entryCopy.picksListOnlyBody : entryCopy.picksListOnlyBodyNoHearts}
      actions={[
        { label: entryCopy.listView, onClick: openPicksList },
        { label: entryCopy.turnOnMap, onClick: () => setPicksOnMap(true) },
      ]}
      trailing={{ label: label.close, onClick: () => setPicksLine(false) }}
    />
  ) : !swipe && deck.length > 0 ? (
    // UI 29-03 E3-1(나중, 끝난 박람회 지도)
    <EntryCard
      title={entryCopy.swipeAsk}
      sub={entryCopy.swipeCount(deck.length)}
      primary={{
        label: entryCopy.swipeStart,
        onClick: () => setSwipe({ step: "screen", items: deck.map(rateItem) }),
      }}
      quiet={{
        label: entryCopy.later,
        onClick: () => {
          setSwipeLater(true);
          rateLater("swipe");
        },
      }}
    />
  ) : heartFlow?.step === "done" ? (
    // UI 29-06 E6-3n
    <EntryCard
      title={entryCopy.heartLeftCount(heartFlow.count)}
      sub={entryCopy.heartLeftSub}
      topRight={{ label: entryCopy.close, onClick: () => setHeartFlow(null) }}
    />
  ) : heartAskOn ? (
    // UI 29-06 E6-1n(알림 없는 판)
    <EntryCard
      title={entryCopy.heartAsk}
      sub={entryCopy.heartAskSub}
      primary={{
        label: entryCopy.heartAskStart,
        onClick: () => setHeartFlow({ step: "screen", items: visitedList.map(rateItem) }),
      }}
      quiet={{
        label: entryCopy.later,
        onClick: () => {
          markHeartAsked();
          rateLater("notify");
        },
      }}
    />
  ) : null;

  return (
    // fixed: 방문객 레이아웃의 폰 폭 기둥(max-w-md)을 벗어나 넓은 화면에서도 지도가 화면을 다 쓴다.
    // 찾기 줄, 칩, 카드는 본문 최대 폭(content-max-width)으로 왼쪽에 띄운다.
    <div
      ref={rootRef}
      className="fixed inset-0 z-0 overflow-hidden bg-v2-bg-layer-basement font-v2-ui"
    >
      <ExhibitionMap
        handleRef={mapRef}
        hideControls
        className="bg-v2-bg-layer-basement"
        width={detail.exhibition.mapWidth}
        height={detail.exhibition.mapHeight}
        booths={booths}
        categories={detail.categories}
        halls={detail.halls}
        floorplan={floorplan}
        entry="whole"
        persistKey={slug}
        exhibitionSlug={slug}
        viewportClassName="inset-0"
        selectedId={selectedId ?? (pickBooth ? pickBooth.id : null)}
        keepKey={answer?.keepKey ?? null}
        safeInsets={mapInsets}
        onSelect={(id) => select(id, "map")}
        renderLayer={renderMapLayer}
      />

      {/* 위: 찾기 줄, 칩, 홀 버튼 */}
      <div
        className={clsx(
          "pointer-events-none absolute left-0 right-0 top-0 z-30 flex flex-col gap-v2-x2 px-v2-x4 pt-safe md:pt-v2-x4",
          q && "bottom-v2-x8",
        )}
      >
        <div ref={topRef} className="flex w-full flex-col gap-v2-x2">
          <div className="pointer-events-auto flex w-full max-w-[var(--roam-v2-size-content-max-width)] items-center gap-v2-x2">
            <BackButton
              fallbackHref="/"
              // 아이콘 왼쪽 16(뒤로 표준): 줄 여백 16에서 단추 안 여백 10만큼 당긴다.
              className="-ml-v2-x2-5 shrink-0 border border-v2-stroke-neutral-muted bg-v2-bg-layer-floating shadow-v2-s3"
            />
            <label className="flex min-w-0 flex-1 items-center gap-v2-x2 rounded-v2-pill border border-v2-stroke-neutral-muted bg-v2-bg-layer-floating px-v2-x3 py-v2-x2-5 shadow-v2-s3">
              <Search
                aria-hidden
                className="size-[var(--roam-v2-icon-size-md)] shrink-0 text-v2-fg-neutral"
              />
              <input
                type="text"
                enterKeyHint="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || !q) return;
                  track("search_submit", {
                    screen: SCREEN.map,
                    exhibitionSlug: slug,
                    props: { booth_count: boothResultCount },
                  });
                  if (results.length === 0)
                    track("search_zero_result", {
                      screen: SCREEN.map,
                      exhibitionSlug: slug,
                    });
                }}
                placeholder={label.searchPlaceholder}
                aria-label={label.searchPlaceholder}
                className="min-w-0 flex-1 bg-v2-bg-transparent text-v2-t5 text-v2-fg-neutral outline-none placeholder:text-v2-fg-placeholder"
              />
              {query && (
                <button
                  type="button"
                  aria-label={label.clearSearch}
                  onClick={() => setQuery("")}
                  className="shrink-0 text-v2-fg-neutral-muted"
                >
                  <X
                    aria-hidden
                    className="size-[var(--roam-v2-icon-size-md)]"
                  />
                </button>
              )}
            </label>
          </div>

          {!q && amenityIds.length > 0 && (
            <div className="pointer-events-auto flex w-full max-w-[var(--roam-v2-size-content-max-width)] gap-v2-between-chips overflow-x-auto pb-v2-x1">
              {amenityIds.map((a) => {
                const Icon = AMENITY_ICON[a.id];
                const on = amenity === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      // UI 27-08 A(12-12 Ted): 칩을 켜면 아래 작은 시설 카드. 카메라는 그대로 둔다(11-27).
                      // 지도 위 시설 표식을 직접 누르는 길(27-08 C)은 고르지 않은 안이라 만들지 않는다.
                      toggleFacility(a.id);
                    }}
                    className={clsx(
                      "flex shrink-0 items-center gap-v2-x1 rounded-v2-pill border px-v2-x2-5 py-v2-x1-5 text-v2-t4 font-v2-medium shadow-v2-s2",
                      on
                        ? "border-v2-stroke-brand-solid bg-v2-bg-brand-weak text-v2-fg-brand"
                        : "border-v2-stroke-neutral-muted bg-v2-bg-layer-floating text-v2-fg-neutral",
                    )}
                  >
                    <Icon
                      aria-hidden
                      className="size-[var(--roam-v2-icon-size-sm)]"
                    />
                    {a.title}
                  </button>
                );
              })}
            </div>
          )}

          {!q && (
            <div className="flex w-full items-center justify-end gap-v2-x2">
              {(isPrefair || isEnded) && (
                <span className="mr-auto">
                  <DatePill
                    icon={
                      <CalendarDays
                        aria-hidden
                        className="size-[var(--roam-v2-icon-size-sm)]"
                      />
                    }
                    text={
                      isPrefair
                        ? entryCopy.opensOn(monthDayKo(detail.exhibition.startDate))
                        : entryCopy.endedOn(monthDayKo(detail.exhibition.endDate))
                    }
                  />
                </span>
              )}
              {/* 나침반은 돌린 동안만 홀 버튼 아래에 선다(iOS #228). 홀 버튼이 없으면 그 자리다. 홀 버튼 아래일 때는
                  줄 높이를 바꾸지 않게 띄워서(날짜 알약이 홀 버튼과 계속 나란하다), 홀 목록이 펼쳐지면 그 아래로 밀린다. */}
              <div className="relative flex flex-col items-end">
                <HallSwitch
                  halls={hallNames}
                  current={hall}
                  onPick={pickHall}
                  className="pointer-events-auto"
                />
                <MapCompass
                  mapRef={mapRef}
                  className={clsx(
                    "pointer-events-auto",
                    hallNames.length >= 2 && "absolute right-0 top-full mt-v2-x2",
                  )}
                  onPress={() =>
                    track("map_control", {
                      screen: SCREEN.map,
                      exhibitionSlug: slug,
                      props: { control: "compass" },
                    })
                  }
                />
              </div>
            </div>
          )}
        </div>

        {q && results.length > 0 && (
          <SearchResults
            results={results}
            hallOf={hallOf}
            onPick={(b, index) => {
              track("search_result_tap", {
                screen: SCREEN.map,
                exhibitionSlug: slug,
                boothId: b.id,
                props: { index },
              });
              setQuery("");
              setAmenity(null);
              setFacility(null);
              // 시설 칸은 카드가 없으니 고르지 않고 지도만 그 칸으로 다가간다(iOS focusOnResult).
              if (!isCardResult(b)) {
                setSelectedId(null);
                focusBooth(b.id, false);
                return;
              }
              select(b.id, "search");
              focusBooth(b.id);
            }}
          />
        )}
      </div>

      {/* 넓은 화면: 확대, 축소 */}
      <div className="absolute right-v2-x4 top-1/2 z-10 hidden -translate-y-1/2 flex-col gap-v2-x1 rounded-v2-pill bg-v2-bg-layer-floating p-v2-x1 shadow-v2-s3 md:flex">
        {(
          [
            ["zoom_in", "map_zoom_in", label.zoomIn, Plus],
            ["zoom_out", "map_zoom_out", label.zoomOut, Minus],
          ] as const
        ).map(([control, legacy, aria, Icon]) => (
          <button
            key={control}
            type="button"
            aria-label={aria}
            onClick={() => {
              trackUiClick({ exhibitionSlug: slug }, legacy);
              track("map_control", {
                screen: SCREEN.map,
                exhibitionSlug: slug,
                props: { control },
              });
              if (control === "zoom_in") mapRef.current?.zoomIn();
              else mapRef.current?.zoomOut();
            }}
            className="flex size-v2-x9 items-center justify-center rounded-v2-full text-v2-fg-neutral active:bg-v2-bg-transparent-pressed"
          >
            <Icon aria-hidden className="size-[var(--roam-v2-icon-size-md)]" />
          </button>
        ))}
      </div>

      {/* 아래: 부스 카드 또는 로미 줄. 아래 여백은 이 묶음 한 곳에서만 준다: 안전 영역 + 8(Figma 18-T).
          카드 칸마다 8을 또 주면 안전 영역이 0이거나 넓은 화면에서 8 + 8로 두 번 들어간다(12-12 Ted).
          부스 카드와 편의시설 카드도 같은 안전 영역 + 8이고 좌우는 16(12-14 Ted, iOS와 같음). */}
      <div
        ref={bottomRef}
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-v2-x4 pb-safe-x2"
      >
        <div className="w-full max-w-[var(--roam-v2-size-content-max-width)]">
          {q ? (
            // 28-08c 찾기 결과가 없으면 로미가 아래 로미 줄 자리에서 말한다. 결과가 있으면 위 목록만.
            results.length === 0 ? (
              <div className="flex w-full flex-col">
                <SearchEmptyLine query={query.trim()} onClear={() => setQuery("")} />
              </div>
            ) : null
          ) : showCard ? (
            <BoothCardV2
              onVisitMarked={(before) => visitMarked(selected, before)}
              onConfirm={showToast}
              onLoginPrompt={closeToast}
              key={selected.id}
              booth={selected}
              onRoute={
                canRoute && selected.code
                  ? () => startRoute(selected.id, "booth_card")
                  : undefined
              }
              arrivedLine={
                arrivedId === selected.id
                  ? system.arrivedLine(
                      label.hallNumber(hallOf(selected), selected.code),
                    )
                  : undefined
              }
              hallName={hallOf(selected)}
              pickReason={
                picksOn && !heartIds.has(selected.id)
                  ? pickReasonOf.get(selected.id)
                  : undefined
              }
              categories={[catById.get(selected.categoryId)].filter(
                (c): c is NonNullable<typeof c> => !!c,
              )}
              exhibitionSlug={slug}
              beforeOpen={isPrefair}
              className="w-full"
            />
          ) : facility && amenity && facility.spots.length > 0 && !answer ? (
            <div className="flex w-full flex-col">
              <FacilityCard
                title={AMENITIES.find((a) => a.id === amenity)?.title ?? ""}
                icon={AMENITY_ICON[amenity]}
                spots={facility.spots}
                index={facility.index}
                onIndex={(index) => setFacility({ ...facility, index })}
                onClose={closeFacility}
                onRoute={
                  canRoute
                    ? (s) =>
                        startFacilityRoute(
                          {
                            title: AMENITIES.find((a) => a.id === amenity)?.title ?? "",
                            point: s.point,
                            boothId: s.boothId,
                            hall: s.hall,
                          },
                          "facility_card",
                        )
                    : undefined
                }
              />
            </div>
          ) : routeCard ? (
            <div className="flex w-full flex-col">{routeCard}</div>
          ) : !answer && entryNode ? (
            <div className="flex w-full flex-col">{entryNode}</div>
          ) : answer ? (
            <div className="flex w-full flex-col">
              {/* Figma 7-05 UI/로미 줄: 테두리 단추 "같이 가요", "다른 것 묻기"와 오른쪽 끝 "괜찮아요"(iOS romiOverlay).
                  "같이 가요"는 길 안내가 되는 날(열린 날, 배치도 있음)에 갈 자리가 있는 편의시설 답에만. */}
              <RomiCard
                title={answer.title}
                sub={answer.sub}
                {...(answer.action
                  ? {
                      // 28-01d: 근처 하트 길 단추와 닫기만(iOS romiOverlay nearbyHeartId).
                      actions: [answer.action],
                      trailing: { label: label.close, onClick: closeAnswer },
                    }
                  : {
                      actions: [
                        ...(answer.facility && canRoute
                          ? [{ label: label.goTogether, onClick: () => startFacilityRoute(answer.facility!) }]
                          : []),
                        {
                          label: label.askOther,
                          onClick: () => {
                            closeAnswer();
                            track("romi_sheet_open", {
                              screen: SCREEN.map,
                              exhibitionSlug: slug,
                              props: { from: "answer" },
                            });
                            setSheet("romi");
                          },
                        },
                      ],
                      trailing: { label: label.noThanks, onClick: closeAnswer },
                    })}
              />
            </div>
          ) : say?.kind === "record" ? (
            <div className="flex w-full flex-col">
              <VisitRecordCard
                key={say.key}
                title={say.pick.text}
                placeholder={say.prompt}
                labels={memoPrompt.labels}
                initial={say.memo}
                onTouch={() => setSay((x) => (x ? { ...x, touched: true } : x))}
                onSave={(text) => {
                  saveMemo(say.boothId, say.name, text, {
                    screen: SCREEN.visitRemembered,
                    exhibitionSlug: slug,
                    show: showToast,
                  });
                  foldSay("engaged");
                }}
                onUndo={() => {
                  restoreRecord(say.boothId, say.before);
                  track("visit_undo", {
                    screen: SCREEN.visitRemembered,
                    exhibitionSlug: slug,
                    boothId: say.boothId,
                    props: { surface: "card" },
                  });
                  foldSay("engaged");
                }}
                onClose={() => foldSay("close")}
              />
            </div>
          ) : say?.kind === "line" ? (
            <div className="flex w-full flex-col">
              <RomiCard
                key={say.key}
                {...splitRomiLine(say.pick)}
                onPointerDown={() => setSay((x) => (x ? { ...x, touched: true } : x))}
                actions={
                  say.action
                    ? [
                        {
                          ...say.action,
                          onClick: () => {
                            say.action?.onClick();
                            foldSay("engaged");
                          },
                        },
                      ]
                    : []
                }
                trailing={{ label: label.close, onClick: () => foldSay("close") }}
              />
            </div>
          ) : (
            <div className="flex w-full flex-col items-center gap-v2-x2">
              <RomiPill
                text={romiLine}
                hint={pillHint}
                onOpen={() => {
                  setPillHint(null);
                  track("romi_sheet_open", {
                    screen: SCREEN.map,
                    exhibitionSlug: slug,
                    props: { from: "map_pill" },
                  });
                  setSheet("romi");
                }}
                trailing={todayBooths.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTodayOpen(true)}
                    className="pointer-events-auto flex min-h-v2-x9 shrink-0 items-center rounded-v2-pill border border-v2-stroke-neutral-muted bg-v2-bg-layer-floating px-v2-x3-5 text-v2-t4 font-v2-medium text-v2-fg-neutral shadow-v2-s2 active:bg-v2-bg-layer-floating-pressed"
                  >
                    {label.todayVisited}
                  </button>
                )}
              />
            </div>
          )}
        </div>
      </div>
      {/* 확인 알림 토스트: 화면 맨 위 안전 영역 바로 아래(오프라인 띠가 있으면 띠 바로 아래). 찾기 줄을 덮어도 된다(12-12 Ted).
          body로 옮겨 그리니 지도 크기(insets)와 찾기 줄 자리는 바뀌지 않는다. */}
      <TopSnackbar state={toast} onClose={closeToast} />
      {todayOpen && (
        <TodaySheet
          booths={todayBooths}
          exhibitionSlug={slug}
          onClose={() => setTodayOpen(false)}
          show={showToast}
        />
      )}
      {pickPreview && pickBooth && currentPick && (
        <FirstPickPreviewSheet
          booth={pickBooth}
          code={pickBooth.code}
          reason={currentPick.reason}
          categoryName={catById.get(pickBooth.categoryId)?.name}
          index={pickIndex}
          total={picks.length}
          head={pickHead}
          detailHref={`/booths/${pickBooth.id}`}
          onHeart={() => pickAction("heart", "preview")}
          onLater={() => pickAction("later", "preview")}
          onDetail={() => {
            saveFirstPicksResume(slug, { picks, index: pickIndex, head: pickHead });
            useBoothPreviewStore.getState().remember(
              boothPreviewOf(pickBooth, {
                hallName: hallOf(pickBooth),
                categoryName: catById.get(pickBooth.categoryId)?.name,
              }),
            );
          }}
          onClose={() => setPickPreview(false)}
          onHeight={setPickPreviewH}
        />
      )}
      {sheet === "romi" && (
        <RomiSheet
          booths={booths}
          records={hydrated ? records : {}}
          hallOf={hallOf}
          exhibitionSlug={slug}
          isOpenDay={isOpenDay}
          canRoute={canRoute}
          facilities={amenityIds
            .filter((a) => ["toilet", "cafe", "restaurant"].includes(a.id))
            .map((a) => ({ id: a.id, title: a.title }))}
          onRoute={(id) => startRoute(id, "romi_sheet")}
          onFacility={(id) => {
            setSheet(null);
            answerFacility(id);
          }}
          onWhereFound={(b) => {
            setSheet(null);
            setSelectedId(null);
            setAmenity(null);
            setFacility(null);
            const place = label.hallNumber(hallOf(b), b.code);
            const whereInput = romiInput({ booth: b.name, place }, ["userToldNearby"]);
            const where = romiPick("where-found", whereInput);
            if (where) romiShown(where, whereInput);
            // 28-01d 근처에 하트 남긴 곳(안 다녀온 곳)이 있으면 한 줄 덧붙이고 그 길을 준다. 없으면 덧붙이지 않는다.
            const near = nearbyHeart(b);
            const nearInput = near ? romiInput({ booth: near.name }, ["userToldNearby", "hasHearts"]) : null;
            const nearPick = near && nearInput ? romiPick("after-where-now", nearInput) : null;
            if (nearPick && nearInput) romiShown(nearPick, nearInput);
            setAnswer({
              title: where?.text ?? romi.whereFound(b.name, place),
              boothId: b.id,
              ...(nearPick && near
                ? {
                    sub: /[.?!]$/.test(nearPick.text) ? nearPick.text : `${nearPick.text}.`,
                    action: canRoute
                      ? {
                          label: label.routeTo(near.name),
                          onClick: () => {
                            romiEngaged(today);
                            startRoute(near.id, "romi_line");
                          },
                        }
                      : undefined,
                  }
                : {}),
            });
            // 사용자가 그 부스가 어디냐고 물었다 — 찾기에서 고르기와 같은 규칙으로 다가간다.
            focusBooth(b.id, false);
          }}
          onPickLeft={(id) => {
            // 7-03 남기신 것 줄: 지도에서 그 부스 카드(5-01, 6-02)를 연다.
            setSheet(null);
            setRomiPage("main");
            select(id, "map");
            focusBooth(id);
          }}
          onDoneForToday={() => setSheet("recap")}
          onFeedback={() => {
            setRomiPage("main");
            setSheet("feedback-romi");
          }}
          onClose={() => {
            setSheet(null);
            setRomiPage("main");
          }}
          initialPage={romiPage}
          justSaid={lastSaid}
          romiDay={today}
          fairId={detail.exhibition.id}
          prefairBody={
            isPrefair
              ? entryCopy.prefairSheetBody(monthDayKo(detail.exhibition.startDate))
              : undefined
          }
          known={
            isEnded || !fairState
              ? undefined
              : {
                  pickedNames: fairState.moodBoothIds
                    .map((id) => boothById.get(id)?.name)
                    .filter((n): n is string => !!n),
                  onSite: fairState.onSite,
                  onPickAgain: () => {
                    setSheet(null);
                    if (moodList.length >= 2) setMoodOpen(true);
                  },
                  onChangeOnsite: () => {
                    const nextOnSite = fairState.onSite === true ? false : true;
                    setFairState(
                      updateFairState(slug, (st) => ({ ...st, onSite: nextOnSite, onsiteAsked: true })),
                    );
                    track("onsite_question_answer", {
                      screen: SCREEN.known,
                      exhibitionSlug: slug,
                      props: { answer: nextOnSite ? "onsite" : "planning", via: "known" },
                    });
                  },
                }
          }
        />
      )}
      {introOpen && <RomiIntroSheet onStart={openMood} onSkip={moodSkipped} />}
      {moodOpen && (
        <MoodSheet
          fairName={detail.exhibition.name}
          pool={moodAll}
          onPicked={moodPicked}
          onSkip={moodSkipped}
        />
      )}
      {sheet === "recap" && (
        <RecapSheet
          slug={slug}
          fairName={detail.exhibition.name}
          stats={fairStats}
          signedIn={signedIn}
          onFeedback={() => setSheet("feedback-recap")}
          onClose={afterRecap}
        />
      )}
      {pickOne?.step === "screen" && (
        <PickOneScreen
          slug={slug}
          items={visitedList.map(rateItem)}
          onBack={() => setPickOne({ step: "card" })}
          onLater={() => {
            setPickOne(null);
            rateLater("pick_one", 0);
          }}
          onPicked={(it, withMemo) => {
            setRateState(readRateState(slug));
            setPickOne({ step: "done", name: it.name, withMemo });
          }}
        />
      )}
      {heartFlow?.step === "screen" && (
        <HeartPickScreen
          slug={slug}
          items={heartFlow.items}
          onLater={() => {
            markHeartAsked();
            setHeartFlow(null);
            rateLater("notify", 0);
          }}
          onDone={(count) => {
            markHeartAsked();
            track("rate_prompt_answered", {
              screen: SCREEN.heartScreen,
              exhibitionSlug: slug,
              props: { surface: "ended_map", mode: "notify", count, input: "button" },
            });
            // 0곳이면 E6-3n 없이 닫는다.
            setHeartFlow(count > 0 ? { step: "done", count } : null);
          }}
        />
      )}
      {swipe?.step === "screen" && (
        <SwipeDeckScreen
          slug={slug}
          items={swipe.items}
          onLater={(index) => {
            // 넘긴 곳까지만 남는다. 이번에 연 동안은 다시 묻지 않는다.
            setRateState(readRateState(slug));
            setSwipe(null);
            setSwipeLater(true);
            rateLater("swipe", index);
          }}
          onDone={(count, lastUndo) => {
            setRateState(readRateState(slug));
            setSwipe({ step: "done", count });
            showToast({
              ...lastUndo,
              onAction: () => {
                lastUndo.onAction?.();
                setRateState(readRateState(slug));
              },
            });
          }}
        />
      )}
      {(sheet === "feedback-romi" || sheet === "feedback-recap") && (
        <FeedbackSheet
          entry={sheet === "feedback-romi" ? "romi" : "recap"}
          exhibitionSlug={slug}
          screen={sheet === "feedback-romi" ? SCREEN.romiSheet : SCREEN.recapSaved}
          onClose={() => (sheet === "feedback-recap" ? afterRecap() : setSheet(null))}
        />
      )}
      {route && (route.step === "pickTarget" || route.step === "askStart") && (
        <RouteSheet
          key={route.step}
          step={route.step}
          booths={booths}
          records={hydrated ? records : {}}
          floorplan={floorplan}
          hallOf={hallOf}
          targetId={route.targetId}
          exhibitionSlug={slug}
          onPickTarget={(id) =>
            setRoute({ ...route, targetId: id, step: "askStart" })
          }
          onPickStart={(id) => drawRoute(route, id)}
          onClose={() => setRoute(null)}
        />
      )}
    </div>
  );
}

function SearchResults({
  results,
  hallOf,
  onPick,
}: {
  results: BoothListItem[];
  hallOf: (b: BoothListItem) => string | undefined;
  onPick: (b: BoothListItem, index: number) => void;
}) {
  return (
    <section className="pointer-events-auto flex min-h-0 w-full max-w-[var(--roam-v2-size-content-max-width)] shrink flex-col overflow-hidden rounded-[var(--roam-v2-trial-radius-card-1)] border border-v2-stroke-neutral-muted bg-v2-bg-layer-floating shadow-v2-s2">
      {/* 결과가 없을 때는 이 판 대신 아래 로미 줄(28-08c, SearchEmptyLine)이 말한다. */}
        <>
          <p className="px-v2-x4 pb-v2-x1 pt-v2-x3 text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
            {system.searchCount(results.length)}
          </p>
          <ul className="overflow-y-auto pb-v2-x2">
            {results.slice(0, 50).map((b, i) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => onPick(b, i)}
                  className="flex w-full flex-col items-start gap-v2-x0-5 px-v2-x4 py-v2-x2-5 text-left active:bg-v2-bg-layer-floating-pressed"
                >
                  <span className="text-v2-t5 font-v2-medium text-v2-fg-neutral">
                    {b.name}
                  </span>
                  <span className="text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">
                    {label.hallNumber(hallOf(b), b.code)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
    </section>
  );
}
