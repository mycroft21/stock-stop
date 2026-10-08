#!/usr/bin/env bash
# 전체 검증. 로컬과 CI가 같은 이 명령 하나를 실행한다.
set -euo pipefail
cd "$(dirname "$0")/.."

RUFF_VERSION=0.16.10

step() { printf '\n==> %s\n' "$1"; }

# ruff는 버전을 고정해 uvx(또는 pipx)로 실행한다. 레포에 Python 의존성을 두지 않기 위해서다.
run_ruff() {
  if command -v uvx >/dev/null 2>&1; then
    uvx --quiet "ruff@${RUFF_VERSION}" "$@"
  elif command -v pipx >/dev/null 2>&1; then
    pipx run --spec "ruff==${RUFF_VERSION}" ruff "$@"
  else
    echo "ruff ${RUFF_VERSION}를 실행하려면 uv 또는 pipx가 필요하다." >&2
    exit 1
  fi
}

step "shellcheck"
shellcheck scripts/*.sh

step "python: ruff lint, format"
run_ruff check .
run_ruff format --check .

step "python: unittest"
if compgen -G "tests/python/test_*.py" >/dev/null; then
  PYTHONPATH=scripts python3 -m unittest discover -s tests/python
else
  echo "(테스트 없음)"
fi

step "js: 의존성 설치 (lockfile 고정)"
npm ci --no-audit --no-fund --loglevel=error

step "js: biome lint, format"
npx biome ci .

step "js: node --test"
mapfile -t js_tests < <(find tests/js -name '*.test.js' | sort)
if ((${#js_tests[@]})); then
  node --test "${js_tests[@]}"
else
  echo "(테스트 없음)"
fi

printf '\ncheck: OK\n'
