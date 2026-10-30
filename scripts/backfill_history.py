"""과거 시세 백필 (docs/spec/data.md 과거 시세).

정기 수집(site/data)과 완전히 따로 site/data/history/에 쌓는다.
정기 수집과 결과 링크(/r/)는 이 폴더를 읽지 않는다.
매 실행 가장 이른 날짜 앞의 1년치를 최신 달부터 한 달씩 받는다.
한 달치는 메모리에서 모두 검증한 뒤에만 쓰고, index.json은 그 달을 다 쓴 뒤 한 번만 저장한다.
그래서 쓴 구간은 언제나 위쪽 날짜와 빈틈없이 이어진다.

    python3 scripts/backfill_history.py            # 실제 API (키 환경변수 필요)
"""

from __future__ import annotations

import argparse
import datetime as dt
import itertools
import os
import sys
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from fetch_prices import (
    DEFAULT_OUT,
    KEY_ENV,
    MAX_COUNT_DROP,
    MAX_EVENT_RATIO,
    SCHEMA_VERSION,
    CollectError,
    DataGoKr,
    Quote,
    parse_ymd,
    read_json,
    to_quotes,
    weekdays,
    write_if_changed,
    ymd,
)

SPAN_DAYS = 365  # 한 번에 거슬러 받는 기간
MAX_FAILURES = 3  # 같은 달이 이만큼 연속으로 검증에 실패하면 거기서 멈춘다

Source = Callable[[str], list[dict]]
Event = tuple[str, int, int]  # (코드, 조정 기준가, 직전 종가)


def month_chunks(start: dt.date, end: dt.date) -> list[tuple[dt.date, dt.date]]:
    """[start, end)를 달 단위 [시작, 끝)으로 나눠 최신 달부터 돌려준다."""
    chunks = []
    hi = end
    while hi > start:
        lo = max(start, (hi - dt.timedelta(days=1)).replace(day=1))
        chunks.append((lo, hi))
        hi = lo
    return chunks


def day_events(quotes: dict[str, Quote], prev: dict[str, int]) -> list[Event]:
    """조정 기준가(종가 − 대비)가 직전 거래일 종가와 다른 종목. 직전 날에 없던 종목은 뺀다."""
    found = []
    for code, q in sorted(quotes.items()):
        before = prev.get(code)
        base = q.close - q.vs
        if before and base > 0 and base != before:
            found.append((code, base, before))
    return found


class History:
    """site/data/history/: index.json, adjust.json, close/YYYYMMDD.json"""

    def __init__(self, root: Path) -> None:
        self.root = root
        index = read_json(root / "index.json", {"dates": [], "v": SCHEMA_VERSION})
        self.dates: list[str] = sorted(index["dates"])
        self.backfill_before: str | None = index.get("backfill_before")
        self.history_start: str | None = index.get("history_start")
        self.failures: dict[str, int] = index.get("failures", {})
        self.adjust: dict[str, list[list]] = read_json(root / "adjust.json", {})

    def close(self, date: str) -> dict[str, int]:
        return read_json(self.root / "close" / f"{date}.json", {})

    def save_index(self) -> None:
        index: dict[str, object] = {"dates": self.dates, "v": SCHEMA_VERSION}
        if self.backfill_before:
            index["backfill_before"] = self.backfill_before
        if self.history_start:
            index["history_start"] = self.history_start
        if self.failures:
            index["failures"] = self.failures
        write_if_changed(self.root / "index.json", index)

    def set_events(self, date: str, events: list[Event]) -> None:
        for code in list(self.adjust):
            kept = [e for e in self.adjust[code] if e[0] != date]
            if kept:
                self.adjust[code] = kept
            else:
                del self.adjust[code]
        for code, base, prev in events:
            self.adjust.setdefault(code, []).append([date, base, prev])
            self.adjust[code].sort()


@dataclass
class Report:
    written: list[str] = field(default_factory=list)
    events: int = 0
    warnings: list[str] = field(default_factory=list)
    error: str | None = None
    done: bool = False


def _check(
    date: str, quotes: dict[str, Quote], prev_date: str, prev: dict[str, int]
) -> list[Event]:
    if len(quotes) < len(prev) * (1 - MAX_COUNT_DROP):
        raise CollectError(
            f"{date}: 종목 수 {len(quotes)}개가 {prev_date}의 {len(prev)}개보다 "
            f"{MAX_COUNT_DROP:.0%} 넘게 적다"
        )
    events = day_events(quotes, prev)
    if events and len(events) >= len(quotes) * MAX_EVENT_RATIO:
        raise CollectError(
            f"{date}: 조정 이벤트가 {len(events)}건({len(events) / len(quotes):.0%})이다. "
            f"{prev_date}와 사이에 빠진 날이 있는 것으로 본다"
        )
    return events


def run(history: History, live: Path, source: Source, log: Callable[[str], None] = print) -> Report:
    report = Report()
    if history.history_start:
        report.done = True
        log(f"{history.history_start} 이전 자료는 없다고 확인했다. 할 일 없음")
        return report

    if history.dates:
        top = history.dates[0]
        top_close = history.close(top)
    else:
        live_dates = read_json(live / "index.json", {"dates": []})["dates"]
        if not live_dates:
            report.error = "정기 수집 날짜가 없어 백필할 기준이 없다"
            return report
        top = sorted(live_dates)[0]
        top_close = read_json(live / "close" / f"{top}.json", {})
    before = history.backfill_before or top
    end = parse_ymd(before)

    for lo, hi in month_chunks(end - dt.timedelta(days=SPAN_DAYS), end):
        month = ymd(lo)[:6]
        try:
            rows = {d: source(d) for d in weekdays(lo, hi)}
        except CollectError as error:
            report.error = f"{month} 받기 실패(이 달은 쓰지 않음): {error}"
            break
        days = sorted(d for d, r in rows.items() if r)
        if not days:
            # 거슬러 올라가다 평일 내내 자료가 없는 달을 만났다: 여기서부터 자료가 있다고 본다
            history.history_start = top
            history.backfill_before = None
            history.save_index()
            report.done = True
            log(f"{month}에 자료가 없다. {top}부터만 있는 것으로 기록한다")
            break
        try:
            quotes: dict[str, dict[str, Quote]] = {}
            for d in days:
                quotes[d], warnings = to_quotes(d, rows[d])
                report.warnings.extend(warnings)
            events: dict[str, list[Event]] = {}
            for prev_d, d in itertools.pairwise(days):
                prev = {c: q.close for c, q in quotes[prev_d].items()}
                events[d] = _check(d, quotes[d], prev_d, prev)
            # 위쪽 경계 날짜는 이 달의 마지막 날을 직전 거래일로 삼아 다시 계산한다
            # (종가는 덮어쓰지 않는다)
            top_quotes, warnings = to_quotes(top, source(top))
            report.warnings.extend(warnings)
            last = {c: q.close for c, q in quotes[days[-1]].items()}
            events[top] = _check(top, top_quotes, days[-1], last)
            changed = [c for c, q in top_quotes.items() if top_close.get(c, q.close) != q.close]
            if changed:
                report.warnings.append(
                    f"{top}: 종가가 저장된 값과 다른 {len(changed)}종목은 저장된 값을 둔다"
                )
        except CollectError as error:
            count = history.failures.get(month, 0) + 1
            history.failures = {month: count}
            if count >= MAX_FAILURES:
                history.history_start = top
                history.backfill_before = None
                report.warnings.append(f"{month}이 {count}번 연속 검증에 실패해 {top}에서 멈춘다")
                report.done = True
            history.save_index()
            report.error = f"{month} 검증 실패(이 달은 쓰지 않음): {error}"
            break

        for d in days:
            write_if_changed(
                history.root / "close" / f"{d}.json", {c: q.close for c, q in quotes[d].items()}
            )
        for d, evs in events.items():
            history.set_events(d, evs)
            report.events += len(evs)
        write_if_changed(history.root / "adjust.json", history.adjust)
        history.dates = sorted(set(history.dates) | set(days))
        history.backfill_before = ymd(lo)
        history.failures = {}
        history.save_index()  # index는 그 달을 다 쓴 뒤 한 번만 바꾼다
        report.written.extend(days)
        log(f"{month}: {len(days)}일 저장")
        top = days[0]
        top_close = {c: q.close for c, q in quotes[top].items()}
    return report


def no_data_as_empty(source: Source) -> Source:
    """옛 날짜에 API가 0건 대신 '자료 없음' 오류 코드(03)를 주면 0건으로 본다."""

    def wrapped(date: str) -> list[dict]:
        try:
            return source(date)
        except CollectError as error:
            if str(error).startswith("API 오류 03"):
                return []
            raise

    return wrapped


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="과거 시세를 site/data/history에 쌓는다.")
    parser.add_argument(
        "--live", type=Path, default=DEFAULT_OUT, help="정기 수집 폴더 (기본 site/data)"
    )
    parser.add_argument("--out", type=Path, default=None, help="쓰는 위치 (기본 <live>/history)")
    args = parser.parse_args(argv)
    key = os.environ.get(KEY_ENV, "").strip()
    if not key:
        print(f"{KEY_ENV} 환경변수가 없다.", file=sys.stderr)
        return 2
    history = History(args.out or args.live / "history")
    report = run(history, args.live, no_data_as_empty(DataGoKr(key).quotes))
    lines = ["## 과거 시세 백필", ""]
    if report.written:
        lines.append(f"- 저장: {report.written[0]}~{report.written[-1]} ({len(report.written)}일)")
    lines.append(
        f"- 가장 이른 날짜: {history.dates[0] if history.dates else '-'}, "
        f"조정 이벤트 {report.events}건"
    )
    if report.done:
        lines.append(f"- 끝: {history.history_start} 이전 자료 없음")
    lines += [f"- 경고: {w}" for w in report.warnings[:20]]
    if report.error:
        lines.append(f"- 오류: {report.error}")
    summary = "\n".join(lines) + "\n"
    print(summary)
    if path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(path, "a", encoding="utf-8") as f:
            f.write(summary)
    return 1 if report.error else 0


if __name__ == "__main__":
    sys.exit(main())
