#!/usr/bin/env python3
"""공공데이터포털 일별 주식시세를 받아 site/data/의 JSON을 갱신한다.

규칙은 docs/spec/data.md를 따른다. Actions에서 의존성 설치 없이 돌도록 표준 라이브러리만 쓴다.

    python3 scripts/fetch_prices.py --days 10                     # 실제 API (키 환경변수 필요)
    python3 scripts/fetch_prices.py --sample --out .sample-data   # 키 없이 가상 데이터
"""

from __future__ import annotations

import argparse
import bisect
import datetime as dt
import heapq
import http.client
import json
import math
import os
import random
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path

KST = dt.timezone(dt.timedelta(hours=9))
REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = REPO_ROOT / "site" / "data"
KEY_ENV = "DATA_GO_KR_SERVICE_KEY"

# 실제 호출(scripts/probe_api.py, 2026-10-13)로 확인한 값.
# 옛 경로(/service/GetStockSecuritiesInfoService/...)는 지금 발급되는 키로 쓸 수 없다.
STOCK_ENDPOINT = (
    "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2"
)
HOLIDAY_ENDPOINT = "https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo"
PAGE_SIZE = 5000  # 하루 약 2,870종목이 한 번에 온다

SCHEMA_VERSION = 1
MAX_COUNT_DROP = 0.05  # 직전 거래일보다 종목 수가 이 비율을 넘게 줄면 실패
MAX_EVENT_RATIO = 0.30  # 한 날짜의 조정 이벤트가 종목 수의 이 비율 이상이면 실패
RETRIES = 3
TIMEOUT_SECONDS = 30
LOOKBACK_DATES = 250  # 직전 종가를 찾을 때 거슬러 보는 최대 거래일 수(약 1년)

CODE_RE = re.compile(r"[0-9A-Z]{6}")


class CollectError(Exception):
    """이 날짜부터는 쓰지 않고 실행을 실패시키는 오류."""


@dataclass(frozen=True)
class Quote:
    code: str
    name: str
    market: str
    close: int
    vs: int
    rate: float


# ---------------------------------------------------------------- 날짜


def ymd(day: dt.date) -> str:
    return day.strftime("%Y%m%d")


def parse_ymd(text: str) -> dt.date:
    return dt.datetime.strptime(text, "%Y%m%d").date()


def kst_today() -> dt.date:
    return dt.datetime.now(KST).date()


def weekdays(start: dt.date, end: dt.date) -> list[str]:
    """start 이상 end 미만의 평일."""
    days = []
    day = start
    while day < end:
        if day.weekday() < 5:
            days.append(ymd(day))
        day += dt.timedelta(days=1)
    return days


def target_dates(existing: list[str], today: dt.date, days: int, recheck: int) -> list[str]:
    """오늘(제외) 이전 days일 안의 빠진 평일 + 이미 있는 최근 recheck개 거래일."""
    have = set(existing)
    missing = [d for d in weekdays(today - dt.timedelta(days=days), today) if d not in have]
    rechecked = existing[-recheck:] if recheck > 0 else []
    return sorted(set(missing) | set(rechecked))


# ---------------------------------------------------------------- 파일


def dump_json(obj: object) -> bytes:
    """결정적인 JSON: 키 정렬, 공백 없음, 끝 줄바꿈. 내용이 같으면 바이트도 같다."""
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return (text + "\n").encode("utf-8")


def write_if_changed(path: Path, obj: object) -> bool:
    data = dump_json(obj)
    if path.exists() and path.read_bytes() == data:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)
    return True


def read_json(path: Path, default: object) -> object:
    if not path.exists():
        return default
    return json.loads(path.read_text("utf-8"))


class Store:
    """site/data의 파일들. 날짜 하나를 처리할 때마다 save()로 디스크에 반영한다."""

    def __init__(self, root: Path) -> None:
        self.root = root
        index = read_json(root / "index.json", {"dates": [], "v": SCHEMA_VERSION})
        if index.get("v") != SCHEMA_VERSION:
            raise CollectError(f"모르는 data 스키마 버전이다: {index.get('v')}")
        self.dates: list[str] = sorted(index["dates"])
        # 다시 받아야 하는데 아직 못 받은 날짜. 실패해도 다음 실행이 이어서 받도록 남긴다.
        self.pending: set[str] = set(index.get("pending", []))
        # 과거 백필(--backfill): 다음에 받을 구간의 끝(이 날짜 미만)과,
        # 더 이전 자료가 없다고 확인한 첫 날짜
        self.backfill_before: str | None = index.get("backfill_before")
        self.history_start: str | None = index.get("history_start")
        self.stocks: dict | None = read_json(root / "stocks.json", None)
        self.adjust: dict[str, list[list]] = read_json(root / "adjust.json", {})
        self.inactive: dict[str, list] = read_json(root / "inactive.json", {})
        self.holidays: dict[str, str] = read_json(root / "holidays.json", {})
        self._closes: dict[str, dict[str, int]] = {}

    def close(self, date: str) -> dict[str, int]:
        if date not in self._closes:
            self._closes[date] = read_json(self.root / "close" / f"{date}.json", {})
        return self._closes[date]

    def prev_date(self, date: str) -> str | None:
        i = bisect.bisect_left(self.dates, date)
        return self.dates[i - 1] if i > 0 else None

    def next_date(self, date: str) -> str | None:
        i = bisect.bisect_right(self.dates, date)
        return self.dates[i] if i < len(self.dates) else None

    def last_close_before(self, code: str, date: str) -> tuple[str, int] | None:
        """date 이전 거래일 중 그 종목이 마지막으로 있던 날과 종가(최근 LOOKBACK_DATES개 안)."""
        i = bisect.bisect_left(self.dates, date)
        for day in reversed(self.dates[max(0, i - LOOKBACK_DATES) : i]):
            close = self.close(day).get(code)
            if close:
                return day, close
        return None

    def set_close(self, date: str, closes: dict[str, int]) -> bool:
        """그 날짜 종가를 쓴다. 새 날짜이거나 종가가 바뀌었으면 True."""
        changed = date not in self.dates or self.close(date) != closes
        self._closes[date] = closes
        write_if_changed(self.root / "close" / f"{date}.json", closes)
        if date not in self.dates:
            bisect.insort(self.dates, date)
        return changed

    def events_on(self, date: str) -> set[tuple[str, int, int]]:
        return {
            (code, e[1], e[2])
            for code, events in self.adjust.items()
            for e in events
            if e[0] == date
        }

    def set_events(
        self, date: str, events: Iterable[tuple[str, int, int]], keep: set[str] = frozenset()
    ) -> None:
        """그 날짜의 조정 이벤트를 바꾼다. keep 종목은 직전 종가를 몰라 기존 이벤트를 둔다."""
        for code in list(self.adjust):
            kept = [e for e in self.adjust[code] if e[0] != date or code in keep]
            if kept:
                self.adjust[code] = kept
            else:
                del self.adjust[code]
        for code, base, prev in events:
            self.adjust.setdefault(code, []).append([date, base, prev])
            self.adjust[code].sort()

    def name_of(self, code: str) -> str:
        if self.stocks:
            for item in self.stocks["items"]:
                if item[0] == code:
                    return item[1]
        if code in self.inactive:
            return self.inactive[code][0]
        return ""

    def save(self) -> None:
        index: dict[str, object] = {"dates": self.dates, "v": SCHEMA_VERSION}
        if self.pending:
            index["pending"] = sorted(self.pending)
        if self.backfill_before:
            index["backfill_before"] = self.backfill_before
        if self.history_start:
            index["history_start"] = self.history_start
        write_if_changed(self.root / "index.json", index)
        if self.stocks is not None:
            write_if_changed(self.root / "stocks.json", self.stocks)
        write_if_changed(self.root / "adjust.json", self.adjust)
        write_if_changed(self.root / "inactive.json", self.inactive)
        write_if_changed(self.root / "holidays.json", self.holidays)


# ---------------------------------------------------------------- API


HttpGet = Callable[[str], bytes]


def http_get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "stock-stop-collector"})
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return response.read()


def redact_url(url: str) -> str:
    return re.sub(r"(serviceKey=)[^&]*", r"\1***", url)


def _same(text: str) -> str:
    return text


def http_error_detail(error: urllib.error.HTTPError, redact: Callable[[str], str] = _same) -> str:
    """오류 응답 본문 앞부분(진단용). 게이트웨이 오류 코드가 여기에 온다. 키를 지운 뒤 자른다."""
    try:
        text = error.read(2000).decode("utf-8", errors="replace")
    except (OSError, AttributeError, http.client.HTTPException):
        return ""
    text = redact(" ".join(re.sub(r"<[^>]+>", " ", text).split()))
    return f"{text[:200]} " if text else ""


def parse_body(raw: bytes, redact: Callable[[str], str] = _same) -> dict:
    """data.go.kr 응답에서 body를 꺼낸다. 오류면 CollectError. 메시지는 키를 지운 뒤 자른다."""
    text = raw.decode("utf-8", errors="replace")
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        # 인증 오류 등은 resultType과 무관하게 XML로 오기도 한다
        shown = redact(text)
        for tag in ("returnAuthMsg", "errMsg", "resultMsg"):
            match = re.search(rf"<{tag}>([^<]*)</{tag}>", shown)
            if match:
                raise CollectError(f"API 오류: {match.group(1)}") from None
        raise CollectError(f"API 응답을 해석할 수 없다: {shown[:200]!r}") from None
    gateway = data.get("OpenAPI_ServiceResponse") if isinstance(data, dict) else None
    if isinstance(gateway, dict):  # 게이트웨이 오류의 JSON 형태
        header = gateway.get("cmmMsgHeader") or {}
        raise CollectError(f"API 오류: {header.get('errMsg')} ({header.get('returnAuthMsg')})")
    response = data.get("response") if isinstance(data, dict) else None
    if not isinstance(response, dict):
        raise CollectError(f"API 응답 형식이 다르다: {redact(text)[:200]!r}")
    header = response.get("header") or {}
    code = str(header.get("resultCode", ""))
    if code not in ("00", "0000"):
        raise CollectError(f"API 오류 {code}: {header.get('resultMsg')}")
    body = response.get("body")
    return body if isinstance(body, dict) else {}


def items_of(body: dict) -> list[dict]:
    """items.item은 0건이면 빈 문자열, 1건이면 객체, 여러 건이면 배열로 온다."""
    items = body.get("items")
    if not isinstance(items, dict):
        return []
    item = items.get("item")
    if isinstance(item, dict):
        return [item]
    if isinstance(item, list):
        return [i for i in item if isinstance(i, dict)]
    return []


def looks_encoded(key: str) -> bool:
    """포털의 Encoding 키(이미 URL 인코딩된 형태)인지. Decoding 키에는 %XX가 없다."""
    return re.search(r"%[0-9A-Fa-f]{2}", key) is not None


def normalize_key(key: str) -> str:
    """Encoding 키를 넣어도 동작하도록 한 번 디코딩한다. 요청할 때 다시 인코딩한다."""
    key = key.strip()
    return urllib.parse.unquote(key) if looks_encoded(key) else key


class DataGoKr:
    """공공데이터포털 호출. 키는 로그·오류 메시지에 남기지 않는다."""

    def __init__(
        self,
        key: str,
        get: HttpGet = http_get,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.key = normalize_key(key)
        self.get = get
        self.sleep = sleep

    def call(self, endpoint: str, params: dict[str, object]) -> dict:
        url = f"{endpoint}?{urllib.parse.urlencode({'serviceKey': self.key, **params})}"
        try:
            return parse_body(self._get(url), self._redact)
        except CollectError as error:
            raise CollectError(self._redact(str(error))) from None

    def _get(self, url: str) -> bytes:
        for attempt in range(RETRIES + 1):
            try:
                return self.get(url)
            except urllib.error.HTTPError as error:
                if error.code < 500 or attempt == RETRIES:
                    detail = http_error_detail(error, self._redact)
                    raise CollectError(f"HTTP {error.code} {detail}({redact_url(url)})") from None
            except (http.client.HTTPException, OSError) as error:  # URLError, 시간 초과, SSL 포함
                if attempt == RETRIES:
                    raise CollectError(f"네트워크 오류: {error} ({redact_url(url)})") from None
            self.sleep(2 ** (attempt + 1))
        raise CollectError("재시도 횟수를 넘었다")

    def _redact(self, text: str) -> str:
        for secret in {self.key, urllib.parse.quote_plus(self.key), urllib.parse.quote(self.key)}:
            if secret:
                text = text.replace(secret, "***")
        return text

    def quotes(self, date: str) -> list[dict]:
        """그 날짜 전 종목. 받은 행 수가 totalCount와 다르면 CollectError."""
        rows: list[dict] = []
        total: int | None = None
        page = 1
        while True:
            body = self.call(
                STOCK_ENDPOINT,
                {"resultType": "json", "numOfRows": PAGE_SIZE, "pageNo": page, "basDt": date},
            )
            if total is None:
                total = int(body.get("totalCount") or 0)
            batch = items_of(body)
            rows.extend(batch)
            if not batch or len(rows) >= total or page >= math.ceil(total / PAGE_SIZE):
                break
            page += 1
        if len(rows) != total:
            raise CollectError(f"{date}: 받은 행 {len(rows)}건이 totalCount {total}건과 다르다")
        return rows


def fetch_holidays(api: DataGoKr, year: int) -> dict[str, str]:
    """한국천문연구원 특일정보의 공휴일(isHoliday=Y)."""
    body = api.call(HOLIDAY_ENDPOINT, {"solYear": year, "numOfRows": 100, "_type": "json"})
    return {
        str(item["locdate"]): str(item.get("dateName", "")).strip()
        for item in items_of(body)
        if str(item.get("isHoliday")) == "Y"
    }


def krx_closures(year: int, public: dict[str, str]) -> dict[str, str]:
    """평일 휴장일(참고용): 공휴일 + 근로자의 날 + 연말 휴장일.

    연말 휴장일은 12월 31일이고, 공휴일이나 주말이면 직전 평일이다. 체결일 판정에는 쓰지 않는다.
    """
    closures = {
        day: name
        for day, name in public.items()
        if day.startswith(str(year)) and parse_ymd(day).weekday() < 5
    }
    may_day = dt.date(year, 5, 1)
    if may_day.weekday() < 5:
        closures.setdefault(ymd(may_day), "근로자의 날")
    year_end = dt.date(year, 12, 31)
    while year_end.weekday() >= 5 or ymd(year_end) in closures:
        year_end -= dt.timedelta(days=1)
    closures.setdefault(ymd(year_end), "연말 휴장일")
    return closures


# ---------------------------------------------------------------- 수집


def parse_rate(value: object) -> float:
    try:
        return round(float(str(value)), 2) + 0.0  # -0.0 → 0.0
    except ValueError:
        return 0.0


def to_quotes(date: str, rows: list[dict]) -> tuple[dict[str, Quote], list[str]]:
    """응답 행을 검증해 Quote로 바꾼다. 형식이 어긋나면 CollectError."""
    quotes: dict[str, Quote] = {}
    skipped: list[str] = []
    for row in rows:
        if str(row.get("basDt")) != date:
            raise CollectError(f"{date}: 다른 날짜의 행이 섞여 있다 ({row.get('basDt')})")
        code = str(row.get("srtnCd", "")).strip()
        if not CODE_RE.fullmatch(code):
            raise CollectError(f"{date}: 단축코드 형식이 아니다: {code!r}")
        if code in quotes:
            raise CollectError(f"{date}: 단축코드가 중복된다: {code}")
        name = str(row.get("itmsNm", "")).strip()
        market = str(row.get("mrktCtg", "")).strip()
        if not name or not market:
            raise CollectError(f"{date} {code}: 종목명이나 시장이 비어 있다")
        try:
            close = int(str(row["clpr"]))
            vs = int(str(row["vs"]))
        except (KeyError, ValueError) as error:
            raise CollectError(f"{date} {code}: 종가·대비 형식 오류 ({error})") from None
        if close <= 0:
            skipped.append(code)
            continue
        quotes[code] = Quote(code, name, market, close, vs, parse_rate(row.get("fltRt")))
    warnings = []
    if skipped:
        warnings.append(
            f"{date}: 종가가 0 이하인 {len(skipped)}종목을 뺐다 ({', '.join(skipped[:5])})"
        )
    return quotes, warnings


@dataclass
class Events:
    found: list[tuple[str, int, int]]  # (코드, 조정 기준가, 직전 종가)
    unknown: set[str]  # 직전 종가를 찾지 못한 종목(신규 상장 등)
    warnings: list[str]


def find_events(
    store: Store, date: str, quotes: dict[str, Quote], prev_close: dict[str, int]
) -> Events:
    """조정 기준가(종가 − 대비)가 직전 종가와 다른 종목.

    직전 거래일에 없던 종목은 목록에서 빠진 종목 정보(inactive), 그다음 이전 날짜 파일에서
    마지막 종가를 찾는다. 같은 날짜를 다시 처리해도 결과가 같아야 하기 때문이다.
    """
    result = Events([], set(), [])
    for code, quote in sorted(quotes.items()):
        prev = prev_close.get(code)
        if prev is None:
            info = store.inactive.get(code)
            if info and info[2] < date:
                prev = info[3]
            else:
                found = store.last_close_before(code, date)
                prev = found[1] if found else None
        if not prev:
            result.unknown.add(code)
            continue
        base = quote.close - quote.vs
        if base <= 0:
            result.warnings.append(f"{date} {code}: 조정 기준가가 {base}라 이벤트로 쓰지 않는다")
        elif base != prev:
            result.found.append((code, base, prev))
    return result


def update_latest(store: Store, date: str, quotes: dict[str, Quote]) -> None:
    """최신 거래일 목록(stocks.json)과 목록에서 빠진 종목(inactive.json)을 맞춘다."""
    old = store.stocks
    if old:
        for item in old["items"]:
            code, name, market, close = item[0], item[1], item[2], item[3]
            if code in quotes:
                continue
            if old["date"] < date:
                store.inactive[code] = [name, market, old["date"], close]
            else:  # 같은 날짜를 다시 받았더니 빠진 경우: 그 전에 마지막으로 있던 날 값으로
                found = store.last_close_before(code, date)
                if found:
                    store.inactive[code] = [name, market, found[0], found[1]]
    for code in quotes:
        store.inactive.pop(code, None)
    store.stocks = {
        "date": date,
        "items": [[q.code, q.name, q.market, q.close, q.rate] for _, q in sorted(quotes.items())],
    }


@dataclass
class Report:
    written: list[str] = field(default_factory=list)
    empty: list[str] = field(default_factory=list)
    kept: list[str] = field(default_factory=list)
    events: list[tuple[str, str, int, int]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    error: str | None = None


def apply_day(store: Store, date: str, quotes: dict[str, Quote], report: Report) -> str | None:
    """하루치를 검증해 반영하고, 다시 받아야 할 다음 거래일을 돌려준다."""
    prev_date = store.prev_date(date)
    prev_close = store.close(prev_date) if prev_date else {}
    if prev_close and len(quotes) < len(prev_close) * (1 - MAX_COUNT_DROP):
        raise CollectError(
            f"{date}: 종목 수 {len(quotes)}개가 직전 거래일 {prev_date}의 "
            f"{len(prev_close)}개보다 {MAX_COUNT_DROP:.0%} 넘게 적다"
        )
    events = find_events(store, date, quotes, prev_close)
    count = len(events.found)
    if count and count >= len(quotes) * MAX_EVENT_RATIO:
        raise CollectError(
            f"{date}: 조정 이벤트가 {count}건({count / len(quotes):.0%})이다. "
            f"직전 거래일({prev_date}) 다음 날 자료가 빠진 것으로 보고 쓰지 않는다"
        )
    report.warnings.extend(events.warnings)
    before = store.events_on(date)
    is_latest = not store.dates or date >= store.dates[-1]
    changed = store.set_close(date, {code: q.close for code, q in quotes.items()})
    store.set_events(date, events.found, keep=events.unknown)
    report.events.extend((date, *event) for event in events.found if event not in before)
    if is_latest:
        update_latest(store, date, quotes)
    return store.next_date(date) if changed else None


Source = Callable[[str], list[dict]]


def collect(
    store: Store, source: Source, targets: list[str], log: Callable[[str], None] | None = None
) -> Report:
    """날짜를 오름차순으로 처리한다. 한 날짜가 실패하면 그 날짜부터는 쓰지 않는다."""
    log = log or print
    report = Report()
    queue = sorted(set(targets) | store.pending)
    queued = set(queue)
    while queue:
        date = heapq.heappop(queue)
        try:
            rows = source(date)
            if not rows:
                if date in store.dates:
                    report.kept.append(date)
                    report.warnings.append(
                        f"{date}: 이미 있는 날짜가 0건으로 왔다. 파일을 유지한다"
                    )
                else:
                    report.empty.append(date)
                log(f"{date}: 0건")
                continue
            quotes, warnings = to_quotes(date, rows)
            report.warnings.extend(warnings)
            following = apply_day(store, date, quotes, report)
        except CollectError as error:
            report.error = str(error)
            log(f"{date}: 실패 — {error}")
            break
        store.pending.discard(date)
        if following:
            store.pending.add(following)  # 실패해도 다음 실행이 이어서 받는다
        store.save()
        report.written.append(date)
        log(f"{date}: {len(quotes)}종목 저장")
        if following and following not in queued:
            heapq.heappush(queue, following)
            queued.add(following)
    return report


def month_chunks(start: dt.date, end: dt.date) -> list[tuple[dt.date, dt.date]]:
    """[start, end)를 달 단위 [시작, 끝)으로 나눠 최신 달부터 돌려준다."""
    chunks = []
    hi = end
    while hi > start:
        lo = max(start, (hi - dt.timedelta(days=1)).replace(day=1))
        chunks.append((lo, hi))
        hi = lo
    return chunks


BACKFILL_SPAN_DAYS = 365


def backfill(store: Store, source: Source, log: Callable[[str], None] | None = None) -> Report:
    """가장 이른 날짜 앞의 1년치를 최신 달부터 한 달씩 받는다(docs/spec/data.md 과거 백필).

    한 달치를 모두 메모리에 받은 뒤에만 쓴다. 중간에 실패하면 그 달은 하나도 쓰지 않아,
    쓴 구간이 언제나 기존 날짜와 빈틈없이 이어진다(빈틈이 있으면 다음 날 조정 이벤트가 틀린다).
    """
    log = log or print
    report = Report()
    if store.history_start:
        log(f"더 이전 자료가 없다고 확인했다({store.history_start}). 할 일 없음")
        return report
    before = store.backfill_before or (store.dates[0] if store.dates else None)
    if not before:
        report.warnings.append("받은 날짜가 없어 백필할 기준이 없다")
        return report
    end = parse_ymd(before)
    start = end - dt.timedelta(days=BACKFILL_SPAN_DAYS)
    have = set(store.dates)
    any_rows = False
    for lo, hi in month_chunks(start, end):
        days = [d for d in weekdays(lo, hi) if d not in have]
        fetched: dict[str, list[dict]] = {}
        try:
            for day in days:
                fetched[day] = source(day)
        except CollectError as error:
            report.error = f"{ymd(lo)[:6]} 받기 실패(이 달은 쓰지 않음): {error}"
            log(report.error)
            break
        with_rows = {d for d, rows in fetched.items() if rows}
        any_rows = any_rows or bool(with_rows)
        pending_before = set(store.pending)

        def prefetched(d: str, cache: dict[str, list[dict]] = fetched) -> list[dict]:
            return cache.pop(d) if d in cache else source(d)

        month = collect(store, prefetched, days, log)
        report.written += month.written
        report.empty += month.empty
        report.events += month.events
        report.warnings += month.warnings
        complete = with_rows <= set(month.written)
        if month.error and not complete:
            # 쓰다 만 달이 생겼다. 그 다음 날짜를 pending에 두면
            # 정기 수집이 빈틈 때문에 막히므로 되돌린다
            store.pending = pending_before
        if complete:
            # 그 달은 다 썼다. 경계 다음 날짜의 재확인이 실패했으면
            # pending에 남아 다음 실행이 받는다
            store.backfill_before = ymd(lo)
        store.save()
        if month.error:
            report.error = month.error
            break
    else:
        if not any_rows:
            store.history_start = before
            store.backfill_before = None
            log(f"{ymd(start)}~{before} 1년 동안 자료가 없다. {before}부터만 있는 것으로 기록한다")
            store.save()
    return report


def update_holidays(
    store: Store,
    api: DataGoKr | None,
    years: Iterable[int],
    report: Report,
    this_year: int,
    extra: dict[str, str] | None = None,
) -> None:
    """holidays.json(참고용 휴장일)을 갱신한다. 실패해도 실행은 실패시키지 않는다."""
    for year in years:
        public: dict[str, str] = {}
        if api is not None:
            try:
                public = fetch_holidays(api, year)
            except CollectError as error:
                report.warnings.append(
                    f"{year}년 특일정보를 받지 못해 휴일 파일을 그대로 둔다: {error}"
                )
                continue
            if not public:
                if year <= this_year:
                    report.warnings.append(f"{year}년 특일정보가 0건이라 휴일 파일을 그대로 둔다")
                continue
        for day in [d for d in store.holidays if d.startswith(str(year))]:
            del store.holidays[day]
        store.holidays.update(krx_closures(year, public))
    if extra:
        store.holidays.update(extra)


# ---------------------------------------------------------------- 가상 데이터


SAMPLE_PREFIXES = ("가짜", "샘플", "연습", "모의", "시험", "예시", "가상", "견본")
SAMPLE_SUFFIXES = ("전자", "화학", "바이오")
SAMPLE_SPLIT = "SMP002"  # 가운데 거래일에 5:1 분할
SAMPLE_DROP = "SMP005"  # 뒤쪽 1/3 동안 목록에서 빠진다


class SampleSource:
    """API 대신 결정적인 가상 시세를 만든다. 분할 1건, 목록에서 빠지는 종목 1건, 가짜 휴일 1일."""

    def __init__(self, window: list[str]) -> None:
        rng = random.Random(20261008)
        self.holiday = window[1] if len(window) > 2 else None
        trading = [d for d in window if d != self.holiday]
        stocks = []
        for i, (prefix, suffix) in enumerate(
            (p, s) for p in SAMPLE_PREFIXES for s in SAMPLE_SUFFIXES
        ):
            market = ("KOSPI", "KOSDAQ", "KONEX")[i % 3]
            stocks.append((f"SMP{i + 1:03d}", prefix + suffix, market, rng.randint(20, 3000) * 50))
        stocks.append(("SMP01K", stocks[0][1] + "우", stocks[0][2], stocks[0][3] // 2))
        prices = {code: price for code, _, _, price in stocks}
        split_day = trading[len(trading) // 2] if len(trading) >= 3 else None
        drop_from = trading[len(trading) * 2 // 3] if len(trading) >= 3 else None
        self.rows: dict[str, list[dict]] = {}
        for day in trading:
            rows = []
            for code, name, market, _ in stocks:
                if code == SAMPLE_DROP and drop_from and day >= drop_from:
                    continue
                base = prices[code]
                if code == SAMPLE_SPLIT and day == split_day:
                    base //= 5
                close = max(1, round(base * (1 + rng.uniform(-0.03, 0.03))))
                vs = close - base
                rows.append(
                    {
                        "basDt": day,
                        "srtnCd": code,
                        "itmsNm": name,
                        "mrktCtg": market,
                        "clpr": str(close),
                        "vs": str(vs),
                        "fltRt": f"{vs / base * 100:.2f}",
                    }
                )
                prices[code] = close
            self.rows[day] = rows

    def __call__(self, date: str) -> list[dict]:
        return list(self.rows.get(date, []))


# ---------------------------------------------------------------- 실행


def summary_markdown(store: Store, report: Report) -> str:
    def with_holiday(day: str) -> str:
        return f"{day}({store.holidays[day]})" if day in store.holidays else day

    latest = store.stocks["date"] if store.stocks else "없음"
    count = len(store.stocks["items"]) if store.stocks else 0
    lines = [
        "## 시세 수집",
        "",
        f"- 결과: {'실패' if report.error else '성공'}",
        f"- 저장한 날짜: {', '.join(report.written) or '없음'}",
        f"- 0건(휴장·미공개): {', '.join(with_holiday(d) for d in report.empty) or '없음'}",
        f"- 최신 거래일: {latest}, {count}종목 / 목록에서 빠진 종목 {len(store.inactive)}개",
    ]
    if report.events:
        lines += [
            "",
            "| 날짜 | 코드 | 종목명 | 조정 기준가 | 직전 종가 | 계수 |",
            "|---|---|---|---|---|---|",
        ]
        for day, code, base, prev in report.events:
            name = store.name_of(code)
            lines.append(f"| {day} | {code} | {name} | {base:,} | {prev:,} | {base / prev:.4f} |")
    if report.warnings:
        lines += ["", "경고:", *(f"- {warning}" for warning in report.warnings)]
    if report.error:
        lines += ["", f"오류: {report.error}"]
    return "\n".join(lines) + "\n"


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="일별 주식시세를 받아 site/data를 갱신한다.")
    parser.add_argument(
        "--days", type=int, default=10, help="오늘 이전 N일 안의 빠진 평일을 받는다 (기본 10)"
    )
    parser.add_argument(
        "--recheck", type=int, default=3, help="이미 있는 최근 M개 거래일을 다시 받는다 (기본 3)"
    )
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="쓰는 위치 (기본 site/data)")
    parser.add_argument("--sample", action="store_true", help="API 대신 가상 데이터를 만든다")
    parser.add_argument(
        "--backfill",
        action="store_true",
        help="가장 이른 날짜 앞의 1년치를 받는다(최신 달부터 한 달씩, 휴일 파일은 건드리지 않는다)",
    )
    parser.add_argument(
        "--today", type=parse_ymd, default=None, help="기준 오늘 YYYYMMDD (기본: 한국 시간 오늘)"
    )
    args = parser.parse_args(argv)
    if args.days < 1 or args.recheck < 0:
        parser.error("--days는 1 이상, --recheck는 0 이상이어야 한다")
    return args


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    today: dt.date = args.today or kst_today()
    if args.sample and args.out.resolve() == DEFAULT_OUT.resolve():
        print(
            "--sample은 site/data에 쓰지 않는다. --out으로 다른 폴더를 지정하라.", file=sys.stderr
        )
        return 2

    api: DataGoKr | None = None
    extra_holidays: dict[str, str] = {}
    if args.sample:
        sample = SampleSource(weekdays(today - dt.timedelta(days=args.days), today))
        source: Source = sample
        if sample.holiday:
            extra_holidays[sample.holiday] = "가짜 휴일"
    else:
        key = os.environ.get(KEY_ENV, "").strip()
        if not key:
            print(f"{KEY_ENV} 환경변수가 없다.", file=sys.stderr)
            return 2
        api = DataGoKr(key)
        source = api.quotes

    try:
        store = Store(args.out)
    except CollectError as error:
        print(error, file=sys.stderr)
        return 1
    if args.backfill:
        report = backfill(store, source)
    else:
        targets = target_dates(store.dates, today, args.days, args.recheck)
        print(f"대상 날짜 {len(targets)}개: {', '.join(targets) or '없음'}")
        report = collect(store, source, targets)
        first_year = int(min([*targets, ymd(today)])[:4])
        years = range(first_year, today.year + 2)
        update_holidays(store, api, years, report, today.year, extra_holidays)
    store.save()

    summary = summary_markdown(store, report)
    print(summary)
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as file:
            file.write(summary)
    return 1 if report.error else 0


if __name__ == "__main__":
    sys.exit(main())
