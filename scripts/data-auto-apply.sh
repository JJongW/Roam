#!/usr/bin/env bash
# 데이터 파일 자동 적용(.github/workflows/data-auto-apply.yml이 부른다).
# docs/decisions/2026-12-13_데이터-파일-자동-적용.md
#
#   scripts/data-auto-apply.sh <dry-run|apply> <파일>...
#
# - data/card-news/<slug>.json   → npm run card-news -- --file <파일> [--apply --yes]
# - data/visitor-info/<slug>.json → npm run visitor-info -- --slug <slug> [--apply]
# - 그 밖의 경로, 지워진 파일은 건너뛴다. intake는 사람이 /admin/intake에서 한다(결정 문서).
# 모든 파일을 먼저 드라이런한다. 하나라도 실패하면 아무것도 쓰지 않고 실패한다.
# apply에서는 드라이런이 다 통과한 뒤 파일마다 쓴다. 하나라도 실패하면 끝에 실패로 끝난다.
# 결과는 $GITHUB_STEP_SUMMARY(없으면 표준 출력만)에 남긴다.
set -uo pipefail

mode="${1:-}"
shift || true
if [[ "$mode" != "dry-run" && "$mode" != "apply" ]]; then
  echo "사용법: scripts/data-auto-apply.sh <dry-run|apply> <파일>..." >&2
  exit 2
fi
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"

targets=()
for f in "$@"; do
  case "$f" in
    data/card-news/*.json | data/visitor-info/*.json)
      if [[ -f "$f" ]]; then targets+=("$f"); else echo "- $f: 파일이 없어 건너뜀(지워진 파일은 DB에서 지우지 않아요)"; fi
      ;;
    *) echo "- $f: 자동 적용 대상이 아니라 건너뜀" ;;
  esac
done

if [[ ${#targets[@]} -eq 0 ]]; then
  echo "적용할 데이터 파일이 없어요"
  echo "적용할 데이터 파일이 없어요" >>"$summary"
  exit 0
fi

# run <단계 이름> <파일> <명령...>: 출력을 요약에 접어 남기고 종료 코드를 돌려준다.
run() {
  local label="$1" file="$2"
  shift 2
  local log rc
  log="$(mktemp)"
  "$@" 2>&1 | tee "$log"
  rc=${PIPESTATUS[0]}
  {
    echo "<details$([[ $rc -ne 0 ]] && echo ' open')><summary>$([[ $rc -eq 0 ]] && echo '✓' || echo '✗') ${label} <code>${file}</code></summary>"
    echo
    echo '```text'
    cat "$log"
    echo '```'
    echo
    echo "</details>"
  } >>"$summary"
  rm -f "$log"
  return "$rc"
}

cmd_for() {
  local f="$1" apply="$2" slug
  slug="$(basename "$f" .json)"
  case "$f" in
    data/card-news/*)
      if [[ "$apply" == 1 ]]; then echo "npm run --silent card-news -- --file $f --apply --yes"; else echo "npm run --silent card-news -- --file $f"; fi
      ;;
    data/visitor-info/*)
      if [[ "$apply" == 1 ]]; then echo "npm run --silent visitor-info -- --slug $slug --apply"; else echo "npm run --silent visitor-info -- --slug $slug"; fi
      ;;
  esac
}

echo "## 드라이런" >>"$summary"
failed=0
for f in "${targets[@]}"; do
  # shellcheck disable=SC2046
  run "드라이런" "$f" $(cmd_for "$f" 0) || failed=1
done
if [[ $failed -ne 0 ]]; then
  echo "**드라이런이 실패해 아무것도 쓰지 않았어요.**" >>"$summary"
  exit 1
fi
if [[ "$mode" == "dry-run" ]]; then
  echo "드라이런만 했어요(쓰지 않음)." >>"$summary"
  exit 0
fi

echo "## 적용" >>"$summary"
for f in "${targets[@]}"; do
  # shellcheck disable=SC2046
  run "적용" "$f" $(cmd_for "$f" 1) || failed=1
done
if [[ $failed -ne 0 ]]; then
  echo "**적용 중 실패한 파일이 있어요. 위 펼친 칸을 보세요.**" >>"$summary"
  exit 1
fi
echo "모두 적용했어요." >>"$summary"
