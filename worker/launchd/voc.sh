#!/bin/zsh
# VOC 고르기 — launchd(kr.roam.voc)가 15분마다 부른다. 맥의 claude -p(구독)로 VOC 빈칸을 채운다.
#
# owl.sh, penguin.sh와 같이 git을 건드리지 않는다: 상시 워커(run.sh)가 같은 worktree를 checkout하므로
# 동시에 하면 충돌한다. 코드를 main에 올린 뒤엔 상시 워커로 worktree를 따라오게 한다:
#   launchctl kickstart -k gui/$(id -u)/kr.roam.worker
set -euo pipefail
cd "${0:A:h}/../.."
exec npm run --silent voc -- "$@"
