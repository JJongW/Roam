#!/bin/zsh
# 취향 태그 자동 태깅 워커 — launchd(kr.roam.autotag)가 띄우고 KeepAlive로 계속 둔다.
# job 표의 taste_autotag(브랜드 한 곳)를 1분마다 집어 claude -p(구독, 도구 끔)로 태그를 고르고 저장한다(0083 적용 뒤).
# 태그 데이터베이스는 이 worktree 옆 Roam-design/taxonomy를 읽는다(AUTOTAG_TAXONOMY_DIR로 바꿀 수 있다).
#
# penguin.sh와 같이 git을 건드리지 않는다. 코드를 main에 올린 뒤엔 상시 워커로 worktree를 따라오게 하고 다시 띄운다:
#   launchctl kickstart -k gui/$(id -u)/kr.roam.worker
#   launchctl kickstart -k gui/$(id -u)/kr.roam.autotag
set -euo pipefail
cd "${0:A:h}/../.."
TAXONOMY="${AUTOTAG_TAXONOMY_DIR:-${PWD:h}/Roam-design/taxonomy}"
exec npm run --silent autotag -- --worker --apply --taxonomy "$TAXONOMY" "$@"
