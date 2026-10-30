#!/usr/bin/env bash
# 운영 서버 cron이 평일 정해진 시각에 수집 워크플로를 실행시킨다(docs/spec/operations.md, ADR 0005).
# 토큰은 명령 인자·출력에 넣지 않는다(파일을 curl -H @로 넘긴다).
set -euo pipefail

AUTH="${STOCK_STOP_AUTH:-$HOME/.config/stock-stop/github-auth}"
URL="https://api.github.com/repos/mycroft21/stock-stop/actions/workflows/update-prices.yml/dispatches"
BODY='{"ref":"main","inputs":{"days":"10","source":"server"}}'

for attempt in 1 2 3; do
  status="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST \
    -H @"$AUTH" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    -d "$BODY" "$URL" || true)"
  if [[ "$status" == 2* ]]; then
    exit 0
  fi
  # 네트워크 오류(000)와 5xx만 다시 시도한다
  status="${status:0:3}"
  if [[ "$status" != 000 && "$status" != 5* ]]; then
    break
  fi
  if ((attempt < 3)); then sleep 10; fi
done

echo "$(date -Is) dispatch 실패: HTTP ${status}" >&2
exit 1
