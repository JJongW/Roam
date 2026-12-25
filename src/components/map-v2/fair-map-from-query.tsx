"use client";

import { useState, type ComponentProps } from "react";
import { useSearchParams } from "next/navigation";
import { FairMapScreen } from "@/components/map-v2/fair-map-screen";

type ScreenProps = ComponentProps<typeof FairMapScreen>;
type BaseProps = Omit<ScreenProps, "initialFocusId" | "initialRoute" | "initialRomi">;

/**
 * 캐시에 든 지도 화면(2026-12-25, docs/decisions/2026-12-25_공개-페이지-캐시.md)은 서버가 주소의 값을 모른다.
 * 예전 서버 페이지가 하던 일을 브라우저에서 같게 한다.
 * - `?booth=<id>`: 그 부스 카드와 초점. 부스가 바뀌면 화면을 처음부터 다시 그린다(예전 `key={booth}`와 같다).
 * - `?booth=<id>&route=1`: 부스 상세 "길 안내"(4-02)로 왔다. 그 부스로 길 안내(UI 9)를 바로 시작한다.
 * - `?romi=known`: 부스 목록 8-04 "답 바꾸기"로 왔다. 로미 시트를 1-07로 연다.
 *
 * route와 romi는 주소에서 사라져도 마지막 값을 쥔다. 화면이 쓰고 나서 주소에서 지우는데(history.replaceState), 예전 서버 값은
 * 그때 바뀌지 않았다(지운 뒤 값이 바뀌면 코치마크 같은 첫 진입 분기가 다시 돈다). 새 값이 들어오면(같은 부스 지도에서
 * 상세 "길 안내"로 `route=1`이 붙어 돌아온 경우) 예전처럼 받는다.
 */
export function FairMapFromQuery(props: BaseProps) {
  const sp = useSearchParams();
  const booth = sp.get("booth") ?? undefined;
  return <FrozenQuery key={booth ?? ""} {...props} booth={booth} route={sp.get("route")} romi={sp.get("romi")} />;
}

function FrozenQuery({
  booth,
  route,
  romi,
  ...props
}: BaseProps & { booth?: string; route: string | null; romi: string | null }) {
  const [held, setHeld] = useState({ route, romi });
  let now = held;
  if ((route !== null && route !== held.route) || (romi !== null && romi !== held.romi)) {
    // 렌더 중 상태 맞추기(React 문서 "이전 렌더의 정보 저장"). 새 값만 받고 사라진 값은 쥔다.
    now = { route: route ?? held.route, romi: romi ?? held.romi };
    setHeld(now);
  }
  return (
    <FairMapScreen
      {...props}
      initialFocusId={booth}
      initialRoute={!!booth && now.route === "1"}
      initialRomi={now.romi === "known" ? "known" : undefined}
    />
  );
}
