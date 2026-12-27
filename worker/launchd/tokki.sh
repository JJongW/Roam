#!/bin/zsh
# 달력토끼(#일정) — launchd가 부른다. 첫 인자가 모드다:
#   tokki.sh --slot   9시 브리핑, 18시 내일 마감(kr.roam.tokki)
#   tokki.sh --poll   새 박람회 추천안과 스레드 답장(kr.roam.tokki-poll, 5분마다)
#
# beaver.sh와 같이 git을 건드리지 않는다: 상시 워커(run.sh)가 같은 worktree를 checkout하므로
# 동시에 하면 충돌한다. 코드를 main에 올린 뒤엔 워커를 재시작하면 worktree가 따라온다:
#   launchctl kickstart -k gui/$(id -u)/kr.roam.worker
set -euo pipefail
cd "${0:A:h}/../.."
exec npm run --silent tokki -- "$@"
