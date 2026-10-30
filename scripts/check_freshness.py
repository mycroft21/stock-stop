"""신선도 확인 (docs/spec/operations.md 신선도 확인, 실행 종류와 실패 규칙).

수집·커밋 뒤에 돈다. 문제가 있으면 메시지를 출력하고 1로 끝난다
(워크플로가 실패해 GitHub이 메일을 보낸다).
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
from pathlib import Path

from fetch_prices import KST

MISSING_WINDOWS = ((dt.time(14, 40), dt.time(15, 30)), (dt.time(19, 0), dt.time(23, 59, 59)))
LATE_AFTER = dt.time(15, 0)
QUIET_BEFORE = dt.time(14, 40)


def is_expected_trading_day(day: dt.date, holidays: dict[str, str]) -> bool:
    return day.weekday() < 5 and day.strftime("%Y%m%d") not in holidays


def expected_date(today: dt.date, holidays: dict[str, str]) -> dt.date:
    """오늘 이전의 마지막 예상 거래일"""
    day = today - dt.timedelta(days=1)
    while not is_expected_trading_day(day, holidays):
        day -= dt.timedelta(days=1)
    return day


def check(
    now: dt.datetime,
    before: list[str],
    after: list[str],
    holidays: dict[str, str],
    *,
    fetch_failed: bool = False,
    source: str = "",
) -> list[str]:
    """실패 이유 목록(비면 통과). now는 시간대가 있는 시각."""
    local = now.astimezone(KST)
    today = local.date()
    t = local.time()
    problems: list[str] = []
    if fetch_failed and not (source == "server" and t < QUIET_BEFORE):
        problems.append("수집 중 오류가 있었다. '시세 수집' 단계 로그를 확인하라.")
    if not is_expected_trading_day(today, holidays):
        return problems
    want = expected_date(today, holidays).strftime("%Y%m%d")
    latest = after[-1] if after else "-"
    if want not in after and any(a <= t <= b for a, b in MISSING_WINDOWS):
        problems.append(f"시세가 아직 없음: 기대 {want}, 최신 {latest}")
    if want in after and want not in before and t >= LATE_AFTER:
        problems.append(f"늦게 들어옴: {want}, {local:%H:%M}")
    return problems


def _dates(path: Path) -> list[str]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))["dates"]
    except (OSError, ValueError, KeyError):
        return []


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--before", type=Path, required=True, help="수집 전 index.json")
    p.add_argument("--after", type=Path, default=Path("site/data/index.json"))
    p.add_argument("--holidays", type=Path, default=Path("site/data/holidays.json"))
    p.add_argument("--fetch-failed", action="store_true")
    p.add_argument("--source", default="")
    p.add_argument("--now", help="ISO 시각(테스트용), 기본은 지금")
    a = p.parse_args(argv)
    now = dt.datetime.fromisoformat(a.now) if a.now else dt.datetime.now(dt.UTC)
    try:
        holidays = json.loads(a.holidays.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        holidays = {}
    problems = check(
        now,
        _dates(a.before),
        _dates(a.after),
        holidays,
        fetch_failed=a.fetch_failed,
        source=a.source,
    )
    notes = list(problems)
    if not problems and a.fetch_failed:
        notes.append("수집 오류가 있었지만 다음 회차가 다시 받는다(14:40 전 서버 회차).")
    for msg in notes:
        level = "error" if problems else "warning"
        print(f"::{level}::{msg}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary and notes:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("\n### 신선도 확인\n\n" + "".join(f"- {m}\n" for m in notes))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
