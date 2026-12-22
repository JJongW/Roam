#!/bin/zsh
# 카드뉴스 자동 잇기 — launchd(kr.roam.card-news-autolink)가 10분마다 부른다. 올라간 편을 인스타 게시물에 잇고 보드를 맞춘다.
#
# voc.sh와 같이 git을 건드리지 않는다: 상시 워커(run.sh)가 같은 worktree를 checkout하므로 동시에 하면 충돌한다.
set -euo pipefail
cd "${0:A:h}/../.."
exec npm run --silent card-news:autolink -- "$@"
