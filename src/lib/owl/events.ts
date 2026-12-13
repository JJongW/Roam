// 지표부엉이(#지표)의 측정 점검 기준: 웹과 iOS가 **실제로 보내는** 앱 이벤트 이름(type app + name).
//
// 고정한 날: 2026-12-02. 뽑은 방법(결정 문서 "측정 점검"):
// - 웹: `src/`에서 `track("이름")`으로 부르는 이름. `APP_EVENT_NAMES`(lib/analytics/app-track.ts)에 적혀 있어도
//   부르는 곳이 없는 이름은 뺐다(아래 WEB_DECLARED_UNSENT). events.test.ts가 `src/`를 다시 훑어 이 목록과 같은지 본다.
// - iOS: Roam-ios dev(f6881dd, origin/dev 39851d1과 분석 코드가 같다)의 `AnalyticsEventName` 중 RoamKit 소스에서
//   부르는 것. Roam-ios는 이 레포에서 읽지 못하니 iOS 목록은 손으로 고친다(iOS가 이름을 더하면 여기도).
//
// 이 목록은 "어제 0건" 점검과 "목록에 없는 이름" 점검에만 쓴다. 서버 수신을 막지 않는다(app-events.ts와 같다).

export const WEB_EVENTS = [
  "account_delete",
  "booth_arrive",
  "booth_card_open",
  "booth_list_category_tap",
  "booth_list_open",
  "booth_list_row_tap",
  "booth_photo_swipe",
  "booth_show_on_map",
  "brand_heart_remove",
  "brand_heart_undo",
  "ended_fair_entry_shown",
  "ended_fair_entry_tap",
  "ended_map_open",
  "hall_switch",
  "heart_add",
  "heart_brand_view",
  "heart_list_view",
  "heart_remove",
  "inbox_item_open",
  "inbox_open",
  "login_complete",
  "login_fail",
  "login_prompt_shown",
  "login_prompt_tap",
  "login_skip",
  "logout",
  "map_control",
  "map_load_result",
  "memo_cleared",
  "memo_saved",
  "memo_undo",
  "nearby_answer",
  "nickname_change_result",
  "offline_band_shown",
  "onboarding_first_pick_preview_open",
  "onboarding_first_three_shown",
  "onboarding_mood_pick",
  "onboarding_mood_shown",
  "onboarding_mood_skip",
  "onboarding_reask_answer",
  "onboarding_reask_shown",
  "onsite_question_answer",
  "prefair_view",
  "rate_pick_one",
  "rate_prompt_answered",
  "rate_prompt_forgot",
  "rate_prompt_later",
  "rate_prompt_shown",
  "rate_prompt_skip",
  "rate_undo",
  "recap_login_choice",
  "recap_save",
  "recap_start",
  "romi_pick_feedback",
  "romi_pick_map_toggle",
  "romi_pick_shown",
  "romi_row_tap",
  "romi_sheet_open",
  "route_just_go",
  "route_line_drawn",
  "route_start",
  "screen_view",
  "search_result_tap",
  "search_submit",
  "search_zero_result",
  "verdict_all_done",
  "verdict_cleared",
  "verdict_later",
  "verdict_pick",
  "verdict_set",
  "visit_mark",
  "visit_undo",
  "visit_unmark",
  "visited_list_open",
  "visited_list_row_tap",
] as const;

/**
 * 웹 APP_EVENT_NAMES에 있지만 부르는 곳이 없는 이름(2026-12-02). 고치지 않고 기록만 한다.
 * romi_line_*는 UI 28 웹(feat/ui28-romi-web)이 track()으로 부르기 시작하면 WEB_EVENTS로 옮긴다.
 */
export const WEB_DECLARED_UNSENT = [
  "app_open",
  "brand_heart_add",
  "fair_open",
  "heart_save_fail",
  "romi_line_action",
  "romi_line_shown",
] as const;

export const IOS_EVENTS = [
  "account_delete",
  "app_open",
  "article_open",
  "booth_arrive",
  "booth_card_open",
  "booth_list_category_tap",
  "booth_list_open",
  "booth_photo_swipe",
  "booth_show_on_map",
  "brand_heart_add",
  "brand_heart_remove",
  "brand_heart_undo",
  "ended_fair_entry_shown",
  "ended_fair_entry_tap",
  "fair_follow_off",
  "fair_follow_on",
  "fair_open",
  "hall_switch",
  "heart_add",
  "heart_brand_view",
  "heart_list_view",
  "heart_remove",
  "heart_save_fail",
  "inbox_item_open",
  "inbox_open",
  "login_complete",
  "login_fail",
  "login_prompt_shown",
  "login_prompt_tap",
  "login_skip",
  "logout",
  "map_control",
  "map_load_result",
  "map_orientation_set",
  "memo_delete",
  "memo_save",
  "nearby_answer",
  "nickname_change_result",
  "offline_band_shown",
  "onboarding_first_pick_preview_open",
  "onboarding_first_three_shown",
  "onboarding_mood_pick",
  "onboarding_mood_shown",
  "onboarding_mood_skip",
  "onboarding_reask_answer",
  "onboarding_reask_shown",
  "onsite_question_answer",
  "open_day_romi_shown",
  "prefair_view",
  "push_ask_answer",
  "push_ask_shown",
  "push_os_result",
  "push_received_open",
  "push_setting_change",
  "recap_list_view",
  "recap_login_choice",
  "recap_save",
  "recap_start",
  "records_export",
  "reentry_card_heart",
  "reentry_card_shown",
  "reentry_home_shown",
  "romi_ask_submit",
  // UI 28 로미 다시(Roam-ios #326). props moment, item / moment, action.
  "romi_line_action",
  "romi_line_shown",
  "romi_pick_feedback",
  "romi_pick_map_toggle",
  "romi_pick_shown",
  "romi_row_tap",
  "romi_sheet_open",
  "route_just_go",
  "route_line_drawn",
  "route_start",
  "screen_view",
  "search_result_tap",
  "search_submit",
  "search_zero_result",
  "verdict_all_done",
  "verdict_later",
  "verdict_pick",
  "verdict_prompt_shown",
  // 부스 상세 보기. 웹 옛 이벤트 이름(type view)을 iOS가 type app + name "view"로 그대로 쓴다.
  "view",
  "visit_mark",
  "visit_unmark",
] as const;

/** iOS AnalyticsEventName에 있지만 부르는 곳이 없는 이름(2026-12-02). */
export const IOS_DECLARED_UNSENT = ["snackbar_collision", "verdict_nothing_left"] as const;

export type OwlPlatform = "web" | "ios";
export const OWL_PLATFORMS: OwlPlatform[] = ["web", "ios"];
export const PLATFORM_LABEL: Record<OwlPlatform, string> = { web: "웹", ios: "iOS" };

export const EVENTS_BY_PLATFORM: Record<OwlPlatform, readonly string[]> = { web: WEB_EVENTS, ios: IOS_EVENTS };

/**
 * "어제 0건" 줄에 싣는 이름. 쓰는 사람이 있는 날이면 거의 늘 생기는 것만 고른다.
 * 드문 이벤트(계정 삭제, 로그아웃 등)까지 넣으면 매일 줄이 길어져 끊긴 것을 못 알아본다.
 * 지표 숫자가 기대는 이름(지도, 하트, 다녀왔어요, 검색)은 꼭 넣는다.
 */
export const WATCH_EVENTS: Record<OwlPlatform, readonly string[]> = {
  web: ["screen_view", "map_load_result", "booth_card_open", "heart_add", "visit_mark", "search_submit"],
  ios: ["app_open", "screen_view", "fair_open", "map_load_result", "booth_card_open", "heart_add", "visit_mark", "search_submit"],
};

/** 지표 숫자가 읽는 이벤트 이름. 정의는 결정 문서 "숫자 정의". */
export const METRIC_EVENTS = {
  mapOpen: "map_load_result",
  heart: "heart_add",
  visit: "visit_mark",
  search: "search_submit",
  loginPrompt: "login_prompt_shown",
  loginDone: "login_complete",
  boothOpen: "booth_card_open",
} as const;
