#!/usr/bin/env bash
# 운영 서버 cron이 5분마다 돌린다(docs/deploy.md). main을 받아 오고, 코드가 바뀌었으면 컨테이너를 다시 띄운다.
# data와 그 밖의 site/ 파일은 서버가 요청마다 디스크에서 읽으므로 아무것도 하지 않는다.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
STATE="${STOCK_STOP_STATE:-$HOME/.stock-stop-deployed}"
COMPOSE=(docker compose -f "$REPO/deploy/compose.yml")
cd "$REPO"

# 배포 전용 clone이라 로컬 변경을 버린다. 강제 푸시에도 멈추지 않는다
git fetch -q origin main
git reset -q --hard origin/main
head="$(git rev-parse HEAD)"
deployed="$(cat "$STATE" 2>/dev/null || true)"

if [[ "$head" == "$deployed" ]]; then
  exit 0
fi

changed() {
  [[ -z "$deployed" ]] || ! git diff --quiet "$deployed" "$head" -- "$@"
}

if changed deploy/; then
  # 설정이 그대로면 up -d는 컨테이너를 다시 만들지 않으므로, 코드까지 확실히 반영되게 다시 만든다
  "${COMPOSE[@]}" up -d --force-recreate
  echo "$(date -Is) recreate ${head:0:7}"
elif changed server/ site/assets/js/lib/; then
  "${COMPOSE[@]}" restart stock-stop
  echo "$(date -Is) restart ${head:0:7}"
fi

# 위 명령이 성공했을 때만 기록한다. 실패하면 다음 회차가 다시 시도한다
echo "$head" >"$STATE"
