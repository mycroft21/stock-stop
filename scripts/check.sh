#!/usr/bin/env bash
# 전체 검증. 로컬과 CI가 같은 이 명령 하나를 실행한다.
set -euo pipefail
cd "$(dirname "$0")/.."

# Python으로 배포되는 도구는 버전을 고정해 uvx(또는 pipx)로 실행한다. 레포에 Python 의존성을 두지 않기 위해서다.
RUFF_VERSION=0.16.10
SHELLCHECK_PY_VERSION=0.11.0.1

step() { printf '\n==> %s\n' "$1"; }

# 사용법: run_pinned <PyPI 패키지==버전> <실행 파일> [인자...]
run_pinned() {
  local spec="$1" bin="$2"
  shift 2
  if command -v uvx >/dev/null 2>&1; then
    uvx --quiet --from "$spec" "$bin" "$@"
  elif command -v pipx >/dev/null 2>&1; then
    pipx run --spec "$spec" "$bin" "$@"
  else
    echo "$spec 를 실행하려면 uv 또는 pipx가 필요하다." >&2
    exit 1
  fi
}

step "shellcheck"
run_pinned "shellcheck-py==${SHELLCHECK_PY_VERSION}" shellcheck scripts/*.sh deploy/*.sh

step "python: ruff lint, format"
run_pinned "ruff==${RUFF_VERSION}" ruff check .
run_pinned "ruff==${RUFF_VERSION}" ruff format --check .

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
js_tests=()
if [[ -d tests/js ]]; then
  mapfile -t js_tests < <(find tests/js -name '*.test.js' | sort)
fi
if ((${#js_tests[@]})); then
  node --test "${js_tests[@]}"
else
  echo "(테스트 없음)"
fi

printf '\ncheck: OK\n'
