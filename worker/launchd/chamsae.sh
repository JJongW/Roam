#!/bin/zsh
# 소식참새(#소식) — launchd(kr.roam.chamsae)가 매일 21시와 로그인할 때 부른다.
# 이미 끝낸 회차면 스크립트가 아무것도 안 하고 끝난다(lib/chamsae/state.ts dueSlot).
#
# beaver.sh, tokki.sh와 같이 git을 건드리지 않는다: 상시 워커(run.sh)가 같은 worktree를 checkout하므로
# 동시에 하면 충돌한다. 코드를 main에 올린 뒤엔 워커를 재시작하면 worktree가 따라온다:
#   launchctl kickstart -k gui/$(id -u)/kr.roam.worker
set -euo pipefail
cd "${0:A:h}/../.."
exec npm run --silent chamsae -- "$@"
