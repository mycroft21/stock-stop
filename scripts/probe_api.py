#!/usr/bin/env python3
"""시세·특일 API의 실제 동작을 확인한다. 수동 실행용이고 키는 출력하지 않는다.

확인 항목은 docs/spec/data.md의 "구현 첫 작업에서 확인할 것"이다. data.go.kr은 Claude Code 클라우드
세션에서 막혀 있어서 GitHub Actions(probe-api 워크플로)에서 돌린다.
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_prices as fp

STOCK_ENDPOINTS = (
    "https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService/getStockPriceInfo",
    "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2",
    "https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2",
)
# 금융위원회_증권상품시세정보(ETF·ETN). 별도 활용신청이 필요하다.
# 이름은 포털 문서 기준 후보이고, 실제로 되는 것을 찾는다.
PRODUCT_BASES = (
    "https://apis.data.go.kr/1160100/service/GetSecuritiesProductInfoService",
    "https://apis.data.go.kr/1160100/GetSecuritiesProductInfoService_V2",
    "https://apis.data.go.kr/1160100/service/GetSecuritiesProductInfoService_V2",
)
PRODUCT_OPS = {
    "ETF": ("getETFPriceInfo", "getETFPriceInfo_V2"),
    "ETN": ("getETNPriceInfo", "getETNPriceInfo_V2"),
}
PRODUCT_SAMPLES = {"ETF": ("069500", "360750"), "ETN": ()}  # KODEX 200, TIGER 미국S&P500
PRODUCT_HISTORY = ("20200102", "20191230", "20150102", "20100104")
KAKAO = "035720"
CLOSED_DAYS = (
    ("20261009", "한글날(금)"),
    ("20261010", "토요일"),
    ("20260501", "근로자의 날(금)"),
    ("20251231", "연말 휴장일 예상(수)"),
    ("20251230", "연말 직전 평일(화)"),
    ("20231229", "연말 휴장일 예상(금, 12/31 일)"),
    ("20231228", "그 직전 평일(목)"),
    ("20221230", "연말 휴장일 예상(금, 12/31 토)"),
    ("20221229", "그 직전 평일(목)"),
)
SCAN_DAYS = 60
EVENT_LINES = 80


def section(title: str) -> None:
    print(f"\n===== {title}")


def guarded(step: Callable[[], None]) -> None:
    """한 항목이 실패해도 나머지 확인은 계속한다. 키는 fp.DataGoKr가 오류 메시지에서 지운다."""
    try:
        step()
    except Exception as error:
        print(f"오류: {type(error).__name__}: {error}")


def recent_trading_day(api: fp.DataGoKr, endpoint: str, today: dt.date) -> str:
    for day in reversed(fp.weekdays(today - dt.timedelta(days=14), today - dt.timedelta(days=1))):
        body = api.call(endpoint, {"resultType": "json", "numOfRows": 1, "pageNo": 1, "basDt": day})
        if int(body.get("totalCount") or 0) > 0:
            return day
    raise fp.CollectError("최근 2주에 자료가 있는 날이 없다")


def check_endpoints(api: fp.DataGoKr, today: dt.date) -> str | None:
    section("1. 엔드포인트")
    working = None
    for endpoint in STOCK_ENDPOINTS:
        try:
            day = recent_trading_day(api, endpoint, today)
            body = api.call(
                endpoint, {"resultType": "json", "numOfRows": 1, "pageNo": 1, "basDt": day}
            )
            item = fp.items_of(body)[0]
            print(f"성공 {endpoint}\n  {day} totalCount={body.get('totalCount')}")
            print(f"  필드: {sorted(item)}")
            print(f"  예: {item}")
            working = working or endpoint
        except (fp.CollectError, IndexError) as error:
            print(f"실패 {endpoint}: {error}")
    return working


def check_products(api: fp.DataGoKr, today: dt.date) -> None:
    """ETF·ETN: 되는 엔드포인트, 하루 건수, 필드, 예시, 자료 시작, 주식 API와 코드 겹침"""
    section("0. 증권상품(ETF·ETN) 시세")
    for kind, ops in PRODUCT_OPS.items():
        found = None
        for base in PRODUCT_BASES:
            for op in ops:
                endpoint = f"{base}/{op}"
                try:
                    day = recent_trading_day(api, endpoint, today)
                except fp.CollectError as error:
                    print(f"실패 {endpoint}: {error}")
                    continue
                found = (endpoint, day)
                break
            if found:
                break
        if not found:
            print(f"{kind}: 되는 엔드포인트가 없다(활용신청 전이면 '등록되지 않은 서비스키')")
            continue
        endpoint, day = found
        rows_of = lambda ep, d: api.call(  # noqa: E731
            ep, {"resultType": "json", "numOfRows": 5000, "pageNo": 1, "basDt": d}
        )
        body = rows_of(endpoint, day)
        rows = fp.items_of(body)
        print(f"{kind} 성공 {endpoint}")
        print(f"  {day} totalCount={body.get('totalCount')} 받은 행 {len(rows)}")
        if rows:
            print(f"  필드: {sorted(rows[0])}")
            print(f"  예: {rows[0]}")
        codes = {r.get("srtnCd") for r in rows}
        for code in PRODUCT_SAMPLES[kind]:
            hit = next((r for r in rows if r.get("srtnCd") == code), None)
            print(f"  {code}: {hit if hit else '없음'}")
        try:
            stock_rows = fp.items_of(rows_of(fp.STOCK_ENDPOINT, day))
            overlap = codes & {r.get("srtnCd") for r in stock_rows}
            print(f"  주식 API와 같은 날 코드 겹침: {len(overlap)}개 {sorted(overlap)[:5]}")
        except fp.CollectError as error:
            print(f"  주식 API 비교 실패: {error}")
        for old in PRODUCT_HISTORY:
            try:
                params = {"resultType": "json", "numOfRows": 1, "pageNo": 1, "basDt": old}
                n = api.call(endpoint, params)
                print(f"  {old}: totalCount={n.get('totalCount')}")
            except fp.CollectError as error:
                print(f"  {old}: 오류 {error}")


def check_page_size(api: fp.DataGoKr, endpoint: str, day: str) -> None:
    section(f"2. 페이지 크기 ({day})")
    for size in (1000, 3000, 5000):
        body = api.call(
            endpoint, {"resultType": "json", "numOfRows": size, "pageNo": 1, "basDt": day}
        )
        received = len(fp.items_of(body))
        print(f"numOfRows={size}: 받은 행 {received}, totalCount {body.get('totalCount')}")


def check_kakao(api: fp.DataGoKr) -> None:
    section("3. 카카오 5:1 분할 (035720, 2021-04)")
    prev_close = None
    for day in fp.weekdays(dt.date(2021, 4, 5), dt.date(2021, 4, 21)):
        rows = api.quotes(day)
        found = [r for r in rows if r.get("srtnCd") == KAKAO]
        if not found:
            print(f"{day}: 전체 {len(rows)}행, 카카오 없음")
            continue
        r = found[0]
        close, vs = int(r["clpr"]), int(r["vs"])
        print(
            f"{day}: clpr={close} vs={vs} 기준가(clpr-vs)={close - vs} 직전 종가={prev_close} "
            f"fltRt={r.get('fltRt')} trqu={r.get('trqu')} lstgStCnt={r.get('lstgStCnt')}"
        )
        prev_close = close


SAMSUNG = "005930"


def check_old_history(api: fp.DataGoKr) -> None:
    """과거 시세 백필용: API가 몇 년도부터 주는지, 옛 자료의 vs도 조정 기준가 대비인지."""
    section("3-1. 과거 자료 범위 (첫 거래일 무렵)")
    for day in [
        "20200102",
        "20191230",
        "20180102",
        "20150102",
        "20120102",
        "20100104",
        "20050103",
        "20000104",
    ]:
        try:
            rows = api.quotes(day)
            print(f"{day}: {len(rows)}행")
        except fp.CollectError as error:
            print(f"{day}: 오류 {error}")
    section("3-2. 삼성전자 50:1 분할 (005930, 2018-05)")
    prev_close = None
    for day in fp.weekdays(dt.date(2018, 4, 26), dt.date(2018, 5, 9)):
        try:
            rows = api.quotes(day)
        except fp.CollectError as error:
            print(f"{day}: 오류 {error}")
            continue
        found = [r for r in rows if r.get("srtnCd") == SAMSUNG]
        if not found:
            print(f"{day}: 전체 {len(rows)}행, 삼성전자 없음")
            continue
        r = found[0]
        close, vs = int(r["clpr"]), int(r["vs"])
        print(
            f"{day}: clpr={close} vs={vs} 기준가(clpr-vs)={close - vs} 직전 종가={prev_close} "
            f"lstgStCnt={r.get('lstgStCnt')}"
        )
        prev_close = close


def check_closed_days(api: fp.DataGoKr, endpoint: str) -> None:
    section("4. 휴장일·주말 건수")
    for day, label in CLOSED_DAYS:
        body = api.call(endpoint, {"resultType": "json", "numOfRows": 1, "pageNo": 1, "basDt": day})
        print(f"{day} {label}: totalCount={body.get('totalCount')}")


def scan(api: fp.DataGoKr, today: dt.date) -> None:
    section(f"5. 최근 {SCAN_DAYS}일 전수 점검")
    prev: dict[str, dict] | None = None
    events: list[str] = []
    changes: list[str] = []
    worst_event_ratio = 0.0
    worst_drop = 0.0
    for day in fp.weekdays(today - dt.timedelta(days=SCAN_DAYS), today):
        rows = api.quotes(day)
        if not rows:
            print(f"{day}: 0건")
            continue
        by_code: dict[str, dict] = {}
        bad = dup = zero = blank_rate = halted = halted_moving = 0
        for r in rows:
            code = str(r.get("srtnCd", ""))
            if not fp.CODE_RE.fullmatch(code):
                bad += 1
            if code in by_code:
                dup += 1
            by_code[code] = r
            if int(r["clpr"]) <= 0:
                zero += 1
            if str(r.get("fltRt", "")).strip() == "":
                blank_rate += 1
            if str(r.get("trqu")) == "0":
                halted += 1
                if int(r["vs"]) != 0:
                    halted_moving += 1
        line = (
            f"{day}: {len(rows)}행 코드형식오류={bad} 중복={dup} 종가0={zero} "
            f"등락률빈칸={blank_rate} 거래량0={halted}(그중 vs≠0 {halted_moving})"
        )
        if prev is not None:
            day_events = []
            for code, r in by_code.items():
                if code not in prev:
                    continue
                base = int(r["clpr"]) - int(r["vs"])
                prev_close = int(prev[code]["clpr"])
                if base != prev_close:
                    day_events.append(code)
                    events.append(
                        f"{day} {code} {r.get('itmsNm')} 기준가={base} 직전종가={prev_close} "
                        f"계수={base / prev_close:.4f} 상장주식수 {prev[code].get('lstgStCnt')}"
                        f"→{r.get('lstgStCnt')} trqu={r.get('trqu')}"
                    )
            vanished = sorted(set(prev) - set(by_code))
            appeared = sorted(set(by_code) - set(prev))
            ratio = len(day_events) / len(by_code)
            drop = max(0.0, 1 - len(by_code) / len(prev))
            worst_event_ratio = max(worst_event_ratio, ratio)
            worst_drop = max(worst_drop, drop)
            line += (
                f" 이벤트={len(day_events)}({ratio:.1%}) 빠짐={len(vanished)} 새로={len(appeared)}"
            )
            for code in vanished:
                changes.append(f"{day} 빠짐 {code} {prev[code].get('itmsNm')}")
            for code in appeared:
                changes.append(f"{day} 새로 {code} {by_code[code].get('itmsNm')}")
        print(line)
        prev = by_code
    print(f"\n최대 이벤트 비율 {worst_event_ratio:.1%}, 최대 종목 수 감소 {worst_drop:.1%}")
    print(f"\n조정 이벤트 {len(events)}건 (앞 {EVENT_LINES}건):")
    for line in events[:EVENT_LINES]:
        print(f"  {line}")
    print(f"\n목록 변화 {len(changes)}건 (앞 {EVENT_LINES}건):")
    for line in changes[:EVENT_LINES]:
        print(f"  {line}")


def check_holidays(api: fp.DataGoKr, year: int) -> None:
    section(f"6. 특일정보 ({year})")
    body = api.call(fp.HOLIDAY_ENDPOINT, {"solYear": year, "numOfRows": 100, "_type": "json"})
    print(f"solMonth 없이: totalCount={body.get('totalCount')}, 행 {len(fp.items_of(body))}")
    holidays = fp.fetch_holidays(api, year)
    for day, name in sorted(holidays.items()):
        print(f"  {day} {name}")
    print("거래소 평일 휴장일(참고용):")
    for day, name in sorted(fp.krx_closures(year, holidays).items()):
        print(f"  {day} {name}")


def run_collector() -> None:
    section("7. 수집기 실행 (최근 21일, 임시 폴더)")
    with tempfile.TemporaryDirectory() as tmp:
        code = fp.main(["--days", "21", "--out", tmp])
        print(f"종료 코드 {code}")
        for path in sorted(Path(tmp).rglob("*.json")):
            print(f"  {path.relative_to(tmp)} {path.stat().st_size:,}B")


def main() -> int:
    key = os.environ.get(fp.KEY_ENV, "").strip()
    if not key:
        print(f"{fp.KEY_ENV} 환경변수가 없다.", file=sys.stderr)
        return 2
    api = fp.DataGoKr(key)
    today = fp.kst_today()
    encoded = "예(디코딩해서 씀)" if fp.looks_encoded(key) else "아니오"
    print(f"키: 길이 {len(key)}, Encoding 키 형태 {encoded}, 정규화 후 길이 {len(api.key)}")
    guarded(lambda: check_products(api, today))
    endpoint = check_endpoints(api, today)
    if endpoint is None:
        print("\n동작하는 시세 엔드포인트가 없어 중단한다.")
        return 1
    fp.STOCK_ENDPOINT = endpoint
    print(f"\n이후 확인은 {endpoint} 로 한다.")
    guarded(lambda: check_page_size(api, endpoint, recent_trading_day(api, endpoint, today)))
    guarded(lambda: check_kakao(api))
    guarded(lambda: check_old_history(api))
    guarded(lambda: check_closed_days(api, endpoint))
    guarded(lambda: scan(api, today))
    guarded(lambda: check_holidays(api, today.year))
    run_collector()
    return 0


if __name__ == "__main__":
    sys.exit(main())
