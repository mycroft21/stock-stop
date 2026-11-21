#!/usr/bin/env python3
"""매달 샀다면(/m/)용 종목별 월초 종가를 만든다(docs/spec/monthly.md). 표준 라이브러리만 쓴다.

정기 수집(site/data)과 과거 시세(site/data/history)의 종가 파일에서 달마다 첫 거래일만 골라
site/data/monthly/<코드>.json = {"v": 1, "m": [[날짜, 종가], ...]}로 쓴다.
다시 만들어도 같은 바이트다.
날짜 합치기는 화면의 mergedView와 같다: history는 live_first보다 이른 날짜만, 그 뒤는 정기 수집.
정기 수집 워크플로만 실행한다(백필과 같은 파일을 쓰지 않는다). 파일은 지우지 않는다.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_prices as fp


def merged_dates(live: Path) -> list[tuple[str, Path]]:
    """(날짜, 종가 파일) 목록, 날짜순"""
    live_dates = fp.read_json(live / "index.json", {}).get("dates", [])
    history = fp.read_json(live / "history" / "index.json", None)
    live_first = (history or {}).get("live_first") or (live_dates[0] if live_dates else None)
    out = []
    if history and live_first:
        out += [
            (d, live / "history" / "close" / f"{d}.json")
            for d in history.get("dates", [])
            if d < live_first
        ]
    out += [(d, live / "close" / f"{d}.json") for d in live_dates]
    return sorted(out)


def first_trading_days(dates: list[tuple[str, Path]]) -> list[tuple[str, Path]]:
    out: list[tuple[str, Path]] = []
    for day, path in dates:
        if not out or out[-1][0][:6] != day[:6]:
            out.append((day, path))
    return out


def build(live: Path) -> int:
    """바뀐 파일 수를 돌려준다"""
    series: dict[str, list[list]] = {}
    for day, path in first_trading_days(merged_dates(live)):
        closes = fp.read_json(path, {})
        for code, close in closes.items():
            series.setdefault(code, []).append([day, close])
    changed = 0
    for code, rows in series.items():
        if fp.write_if_changed(live / "monthly" / f"{code}.json", {"v": 1, "m": rows}):
            changed += 1
    return changed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="종목별 월초 종가(site/data/monthly)를 만든다.")
    parser.add_argument("--live", type=Path, default=fp.DEFAULT_OUT, help="정기 수집 폴더")
    args = parser.parse_args(argv)
    changed = build(args.live)
    print(f"월초 종가: {changed}개 파일 바뀜")
    return 0


if __name__ == "__main__":
    sys.exit(main())
