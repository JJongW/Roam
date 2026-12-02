#!/bin/zsh
# 우편펭귄 초안 워커(#연락) — launchd(kr.roam.penguin)가 띄우고 KeepAlive로 계속 둔다.
# Vercel이 넣은 "초안 대기"(job 표, type penguin_draft)를 15초마다 집어 claude -p(구독)로 쓴다.
#
# chamsae.sh, owl.sh와 같이 git을 건드리지 않는다: 상시 워커(run.sh)가 같은 worktree를 checkout하므로
# 동시에 하면 충돌한다. 코드를 main에 올린 뒤엔 상시 워커로 worktree를 따라오게 하고, 펭귄을 다시 띄운다:
#   launchctl kickstart -k gui/$(id -u)/kr.roam.worker
#   launchctl kickstart -k gui/$(id -u)/kr.roam.penguin
set -euo pipefail
cd "${0:A:h}/../.."
exec npm run --silent penguin -- "$@"
