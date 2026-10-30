"""과거 시세 백필 (docs/spec/data.md 과거 시세).

정기 수집(site/data)과 완전히 따로 site/data/history/에 쌓는다.
정기 수집과 결과 링크(/r/)는 이 폴더를 읽지 않는다.
매 실행 위쪽 경계 앞의 12개월을 최신 달부터 한 달씩 받는다(달은 언제나 1일에서 시작한다).
한 달치는 메모리에서 모두 검증한 뒤에만 쓰고, index.json은 그 달을 다 쓴 뒤 한 번만 저장한다.
그래서 쓴 구간은 언제나 위쪽 날짜와 빈틈없이 이어진다.

    python3 scripts/backfill_history.py            # 실제 API (키 환경변수 필요)
    python3 scripts/backfill_history.py --reset    # 멈춘 백필을 다시 시작(멈춤 기록만 지운다)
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

MONTHS_PER_RUN = 12
MAX_FAILURES = 3  # 같은 달이 서로 다른 실행에서 이만큼 연속 검증에 실패하면 포기한다
EMPTY_CONFIRMS = 3  # 평일 내내 0건인 달을 서로 다른 실행에서 이만큼 확인해야 자료 시작으로 본다

Source = Callable[[str], list[dict]]
Event = tuple[str, int, int]  # (코드, 조정 기준가, 직전 종가)


def first_of_month(day: dt.date) -> dt.date:
    return day.replace(day=1)


def prev_month(day: dt.date) -> dt.date:
    return first_of_month(first_of_month(day) - dt.timedelta(days=1))


def month_chunks(end: dt.date, months: int) -> list[tuple[dt.date, dt.date]]:
    """end 바로 앞부터 months개 달을 [1일, 끝)으로, 최신 달부터. 첫 달만 end에서 잘릴 수 있다."""
    chunks = []
    hi = end
    for _ in range(months):
        lo = first_of_month(hi - dt.timedelta(days=1))
        chunks.append((lo, hi))
        hi = lo
    return chunks


class History:
    """site/data/history/: index.json, adjust.json, unresolved.json, close/YYYYMMDD.json"""

    def __init__(self, root: Path) -> None:
        self.root = root
        index = read_json(root / "index.json", {"dates": [], "v": SCHEMA_VERSION})
        if index.get("v") != SCHEMA_VERSION:
            raise CollectError(f"모르는 history 스키마 버전이다: {index.get('v')}")
        self.dates: list[str] = sorted(index["dates"])
        self.live_first: str | None = index.get("live_first")
        self.backfill_before: str | None = index.get("backfill_before")
        self.history_start: str | None = index.get("history_start")
        self.stop_reason: str | None = index.get("stop_reason")
        self.failures: dict[str, int] = index.get("failures", {})
        self.empty_checks: dict[str, int] = index.get("empty_checks", {})
        self.adjust: dict[str, list[list]] = read_json(root / "adjust.json", {})
        # 가장 이른 날짜 쪽에서 직전 종가를 몰라 이벤트를 보류한 종목: {코드: [날짜, 조정 기준가]}
        self.unresolved: dict[str, list] = read_json(root / "unresolved.json", {})

    def close(self, date: str) -> dict[str, int]:
        return read_json(self.root / "close" / f"{date}.json", {})

    def save_index(self) -> None:
        index: dict[str, object] = {"dates": self.dates, "v": SCHEMA_VERSION}
        for name in ("live_first", "backfill_before", "history_start", "stop_reason"):
            if getattr(self, name):
                index[name] = getattr(self, name)
        for name in ("failures", "empty_checks"):
            if getattr(self, name):
                index[name] = getattr(self, name)
        write_if_changed(self.root / "index.json", index)

    def add_event(self, date: str, code: str, base: int, prev: int) -> None:
        events = [e for e in self.adjust.get(code, []) if e[0] != date]
        events.append([date, base, prev])
        self.adjust[code] = sorted(events)

    def clear_events(self, date: str) -> None:
        for code in list(self.adjust):
            kept = [e for e in self.adjust[code] if e[0] != date]
            if kept:
                self.adjust[code] = kept
            else:
                del self.adjust[code]

    def write_split_adjust(self) -> None:
        """adjust.json을 코드 첫 글자별로 나눠 adjust/<글자>.json에 쓴다(화면이 한 조각만 받게)."""
        parts: dict[str, dict[str, list[list]]] = {}
        for code, events in self.adjust.items():
            parts.setdefault(code[0], {})[code] = events
        for head in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ":
            path = self.root / "adjust" / f"{head}.json"
            if head in parts or path.exists():
                write_if_changed(path, parts.get(head, {}))

    def stop(self, reason: str) -> None:
        self.history_start = self.dates[0] if self.dates else self.live_first
        self.stop_reason = reason
        self.backfill_before = None


@dataclass
class Report:
    written: list[str] = field(default_factory=list)
    events: int = 0
    warnings: list[str] = field(default_factory=list)
    error: str | None = None
    done: bool = False


def check_day(
    date: str,
    quotes: dict[str, Quote],
    prev_date: str,
    last_seen: dict[str, int],
    prev_count: int,
) -> tuple[list[Event], dict[str, int]]:
    """하루를 검증하고 (이벤트, 직전 종가를 모르는 종목의 조정 기준가)를 돌려준다.

    직전 종가는 이 달에서 그 종목을 마지막으로 본 날의 종가다(정기 수집과 같은 뜻).
    """
    if prev_count and len(quotes) < prev_count * (1 - MAX_COUNT_DROP):
        raise CollectError(
            f"{date}: 종목 수 {len(quotes)}개가 {prev_date}의 {prev_count}개보다 "
            f"{MAX_COUNT_DROP:.0%} 넘게 적다"
        )
    events: list[Event] = []
    unknown: dict[str, int] = {}
    for code, q in sorted(quotes.items()):
        base = q.close - q.vs
        before = last_seen.get(code)
        if base <= 0:
            continue
        if before is None:
            unknown[code] = base
        elif base != before:
            events.append((code, base, before))
    if events and len(events) >= len(quotes) * MAX_EVENT_RATIO:
        raise CollectError(
            f"{date}: 조정 이벤트가 {len(events)}건({len(events) / len(quotes):.0%})이다. "
            f"{prev_date}와 사이에 빠진 날이 있는 것으로 본다"
        )
    return events, unknown


def live_first_date(live: Path) -> str | None:
    dates = read_json(live / "index.json", {"dates": []})["dates"]
    return min(dates) if dates else None


def run(history: History, live: Path, source: Source, log: Callable[[str], None] = print) -> Report:
    report = Report()
    # 조각 파일이 생기기 전에 쌓인 adjust.json도 나눠 둔다(멈춘 뒤에도, 받을 달이 없어도)
    history.write_split_adjust()
    if history.history_start:
        report.done = True
        log(f"멈춤({history.stop_reason}): {history.history_start} 이전은 받지 않는다")
        return report
    if not history.live_first:
        history.live_first = live_first_date(live)
        if not history.live_first:
            report.error = "정기 수집 날짜가 없어 백필할 기준이 없다"
            return report
    if history.dates:
        top = history.dates[0]
        top_close = history.close(top)
    else:
        top = history.live_first
        top_close = read_json(live / "close" / f"{top}.json", {})
    before = parse_ymd(history.backfill_before or top)

    for lo, hi in month_chunks(before, MONTHS_PER_RUN):
        month = ymd(lo)[:6]
        full_month = hi.day == 1
        # 1) 받기: 이 달 평일 + 위쪽 경계 날짜. 실패하면 이 달은 쓰지 않는다
        try:
            rows = {d: source(d) for d in weekdays(lo, hi)}
            top_rows = source(top)
        except CollectError as error:
            report.error = f"{month} 받기 실패(이 달은 쓰지 않음): {error}"
            break
        if not top_rows:
            report.error = f"이미 있는 경계 날짜 {top}가 0건으로 왔다. 다음 실행이 다시 받는다"
            break
        days = sorted(d for d, r in rows.items() if r)
        if not days:
            if not full_month:
                # 달 일부만 남은 구간(휴장일뿐일 수 있다)은 자료 시작으로 보지 않고 넘어간다
                history.backfill_before = ymd(lo)
                history.save_index()
                continue
            count = history.empty_checks.get(month, 0) + 1
            history.empty_checks = {month: count}
            if count >= EMPTY_CONFIRMS:
                history.stop("no_data")
                report.done = True
                log(f"{month}이 {count}번 연속 0건이다. {history.history_start}부터 본다")
            else:
                report.warnings.append(
                    f"{month}이 평일 내내 0건이다({count}/{EMPTY_CONFIRMS}). 다시 확인한다"
                )
            history.save_index()
            break
        # 2) 검증: 메모리에서만
        try:
            quotes: dict[str, dict[str, Quote]] = {}
            for d in days:
                quotes[d], warnings = to_quotes(d, rows[d])
                report.warnings.extend(warnings)
            first = days[0]
            events: dict[str, list[Event]] = {first: []}
            pending: dict[str, list] = {
                c: [first, q.close - q.vs] for c, q in quotes[first].items() if q.close - q.vs > 0
            }
            last_seen = {c: q.close for c, q in quotes[first].items()}
            for prev_d, d in itertools.pairwise(days):
                events[d], unknown = check_day(d, quotes[d], prev_d, last_seen, len(quotes[prev_d]))
                for code, base in unknown.items():
                    pending.setdefault(code, [d, base])
                last_seen.update({c: q.close for c, q in quotes[d].items()})
            top_quotes, warnings = to_quotes(top, top_rows)
            report.warnings.extend(warnings)
            events[top], top_unknown = check_day(
                top, top_quotes, days[-1], last_seen, len(quotes[days[-1]])
            )
        except CollectError as error:
            count = history.failures.get(month, 0) + 1
            history.failures = {month: count}
            if count >= MAX_FAILURES:
                history.stop("gave_up")
                report.done = True
                report.warnings.append(
                    f"{month}이 {count}번 연속 검증에 실패해 멈춘다(--reset으로 다시 시작)"
                )
            history.save_index()
            report.error = f"{month} 검증 실패(이 달은 쓰지 않음): {error}"
            break
        changed = [c for c, q in top_quotes.items() if top_close.get(c, q.close) != q.close]
        if changed:
            report.warnings.append(
                f"{top}: 종가가 저장된 값과 다른 {len(changed)}종목은 저장된 값을 둔다"
            )

        # 3) 쓰기: 날짜 파일과 조정 이벤트를 다 쓴 뒤 index를 한 번 바꾼다
        for d in days:
            closes = {c: q.close for c, q in quotes[d].items()}
            write_if_changed(history.root / "close" / f"{d}.json", closes)
        for d in [*days, top]:
            history.clear_events(d)
            for code, base, prev in events[d]:
                history.add_event(d, code, base, prev)
                report.events += 1
        # 위쪽에서 보류했던 종목(경계 날짜에 처음 보인 종목 포함):
        # 이 달에서 마지막으로 본 종가로 정한다
        waiting = {**history.unresolved, **{c: [top, b] for c, b in top_unknown.items()}}
        still: dict[str, list] = {}
        for code, (date, base) in waiting.items():
            prev = last_seen.get(code)
            if prev is None:
                still[code] = [date, base]
            elif base != prev:
                history.add_event(date, code, base, prev)
                report.events += 1
        for code, item in pending.items():
            still.setdefault(code, item)
        history.unresolved = still
        write_if_changed(history.root / "adjust.json", history.adjust)
        history.write_split_adjust()
        write_if_changed(history.root / "unresolved.json", history.unresolved)
        history.dates = sorted(set(history.dates) | set(days))
        history.backfill_before = ymd(lo)
        history.failures = {}
        history.empty_checks = {}
        history.save_index()
        report.written.extend(days)
        log(f"{month}: {len(days)}일 저장")
        top = first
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
    parser.add_argument("--live", type=Path, default=DEFAULT_OUT, help="정기 수집 폴더")
    parser.add_argument("--out", type=Path, default=None, help="쓰는 위치 (기본 <live>/history)")
    parser.add_argument("--reset", action="store_true", help="멈춤 기록을 지우고 다시 시작한다")
    args = parser.parse_args(argv)
    history = History(args.out or args.live / "history")
    if args.reset:
        history.history_start = history.stop_reason = None
        history.failures, history.empty_checks = {}, {}
        history.save_index()
        print("멈춤 기록을 지웠다. 다음 실행이 이어서 받는다")
        return 0
    key = os.environ.get(KEY_ENV, "").strip()
    if not key:
        print(f"{KEY_ENV} 환경변수가 없다.", file=sys.stderr)
        return 2
    report = run(history, args.live, no_data_as_empty(DataGoKr(key).quotes))
    lines = ["## 과거 시세 백필", ""]
    if report.written:
        lines.append(
            f"- 저장: {min(report.written)}~{max(report.written)} ({len(report.written)}일)"
        )
    first = history.dates[0] if history.dates else "-"
    lines.append(f"- 가장 이른 날짜: {first}, 새 조정 이벤트 {report.events}건")
    if report.done:
        lines.append(f"- 멈춤({history.stop_reason}): {history.history_start} 이전은 받지 않는다")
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
