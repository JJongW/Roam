"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Footprints,
  Heart,
  LogOut,
  MessageCircleOff,
  MessageSquareText,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import { BottomSheet } from "@/components/map-v2/bottom-sheet";
import { FeedbackSheet } from "@/components/feedback/feedback-sheet";
import { queueSnackbar } from "@/components/v2/snackbar";
import { useAuthStore } from "@/lib/stores/auth";
import { isVisited, useVisitStore } from "@/lib/stores/visit";
import { useBrandHeartStore, loadBrandHearts } from "@/lib/stores/brand-hearts";
import { useHydrated } from "@/lib/hooks/use-hydrated";
import { useBoothMeta } from "@/lib/me/use-booth-meta";
import { feedback, label, system } from "@/lib/copy/v1";
import { SCREEN, track } from "@/lib/analytics/app-track";
import { providerName } from "@/lib/me/view";
import { romiProactiveOff, setRomiProactiveOff } from "@/lib/romi/memory";
import { GroupLabel, InfoRow, MePage, PageTitle, SwitchRow } from "./me-ui";

/**
 * 15-01 설정. 웹에 있는 것만 둔다.
 * - 빼 둔 것: 알림(13-09, 웹은 푸시를 보내지 않는다), 지도 보기와 홀 이름 보기, 위치 권한(iOS 기기 설정),
 *   기록 내보내기(웹에 내보내기가 없다), 버전(앱 버전).
 * - 로그인 전에는 프로필, 계정 묶음을 두지 않는다. 하트 남긴 브랜드는 이 브라우저의 하트로 연다(12-13).
 */
export function SettingsScreen() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const hydrated = useHydrated();
  const records = useVisitStore((s) => s.records);
  const brandHearts = useBrandHeartStore((s) => s.hearts);
  const [askLogout, setAskLogout] = useState(false);
  const closeLogout = useCallback(() => setAskLogout(false), []);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const closeFeedback = useCallback(() => setFeedbackOpen(false), []);

  useEffect(() => {
    loadBrandHearts();
    track("screen_view", { screen: SCREEN.settings, props: { signed_in: !!user } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "박람회 2곳": 다녀온 부스가 든 박람회 수. 부스의 박람회를 알아야 해서 이름을 불러온다(다녀온 기록 6-10과 같은 길).
  const visitedIds = useMemo(
    () => (hydrated ? Object.keys(records).filter((id) => isVisited(records[id])) : []),
    [records, hydrated],
  );
  const meta = useBoothMeta(visitedIds);
  const visitedFairs = new Set(
    visitedIds.map((id) => meta[id]?.exhibitionId).filter(Boolean),
  ).size;
  const brandCount = Object.keys(brandHearts).length;
  // 28-06 로미가 먼저 말 걸지 않기(기본 꺼짐). 이 브라우저에 둔다(기기 저장).
  const [romiQuiet, setRomiQuiet] = useState(false);
  useEffect(() => {
    // 브라우저 저장소(외부 상태)를 읽은 결과다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRomiQuiet(romiProactiveOff());
  }, []);
  const provider = providerName(user?.provider);

  return (
    <MePage back="/me">
      <PageTitle title={label.settings} />
      {user && (
        <InfoRow
          icon={UserRound}
          title={user.nickname}
          sub={provider ? system.loggedInWith(provider) : undefined}
          value={label.profile}
          href="/me/profile"
        />
      )}

      {/* 28-06 "로미" 묶음: 웹 설정엔 지도 묶음이 없어 내 기록 위에 둔다(Figma는 지도 묶음 아래, 내 기록 위). */}
      <GroupLabel>{label.romiGroup}</GroupLabel>
      <SwitchRow
        icon={MessageCircleOff}
        title={label.romiQuiet}
        on={romiQuiet}
        onChange={(on) => {
          setRomiQuiet(on);
          setRomiProactiveOff(on);
        }}
      />

      <GroupLabel>{label.myRecords}</GroupLabel>
      {/* 로그인 전에도 이 브라우저의 하트로 연다(12-13 Ted). 숫자는 브랜드 하트 저장소만 센다(로그인 전 부스 하트의
          브랜드는 14-10을 열어야 알 수 있어 여기서 부스 상세를 부르지 않는다). */}
      <InfoRow
        icon={Heart}
        title={label.heartedBrands}
        value={user && brandCount > 0 ? label.placesStat(brandCount) : undefined}
        href="/me/brands"
      />
      <InfoRow
        icon={Footprints}
        title={label.visited}
        value={visitedFairs > 0 ? label.fairsStat(visitedFairs) : undefined}
        href="/visited"
      />

      <GroupLabel>{label.info}</GroupLabel>
      <InfoRow icon={ShieldCheck} title={label.privacy} href="/privacy" />
      <InfoRow icon={BookOpen} title={label.terms} href="/terms" />
      {/* 의견 보내기(2026-12-08): "정보" 묶음 맨 아래. 로그인 없이 연다. */}
      <InfoRow icon={MessageSquareText} title={feedback.title} onClick={() => setFeedbackOpen(true)} />

      {user && (
        <>
          <GroupLabel>{label.account}</GroupLabel>
          <InfoRow icon={LogOut} title={label.logout} onClick={() => setAskLogout(true)} />
          <InfoRow icon={Trash2} title={label.deleteAccount} href="/me/delete" />
        </>
      )}

      {feedbackOpen && <FeedbackSheet entry="settings" screen={SCREEN.settings} onClose={closeFeedback} />}

      {askLogout && (
        // 15-09 로그아웃 시트
        <BottomSheet ariaLabel={system.logoutTitle} onClose={closeLogout}>
          <div className="flex flex-col gap-v2-x1">
            <p className="text-v2-t7 font-v2-bold tracking-v2-card-title">{system.logoutTitle}</p>
            <p className="text-v2-t4 font-v2-medium text-v2-fg-neutral-muted">{system.logoutBody}</p>
          </div>
          <button
            type="button"
            onClick={async () => {
              track("logout", { screen: SCREEN.logout });
              await logout();
              // 15-10: 로그인 전 모양 마이페이지에서 v2 스낵바로 알린다(옛 sonner 토스트는 위 가운데에 다른 모양으로 떴다).
              queueSnackbar(system.logoutDone);
              router.replace("/me");
            }}
            className="flex h-v2-x13 items-center justify-center rounded-v2-r3 bg-v2-bg-neutral-solid text-v2-t5 font-v2-bold text-v2-fg-on-neutral-solid active:bg-v2-bg-neutral-solid-pressed"
          >
            {label.logout}
          </button>
          <button
            type="button"
            onClick={closeLogout}
            className="flex h-v2-x12 items-center justify-center text-v2-t4 font-v2-bold text-v2-fg-neutral"
          >
            {label.cancel}
          </button>
        </BottomSheet>
      )}
    </MePage>
  );
}
