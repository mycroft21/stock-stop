import datetime as dt
import http.client as http_client
import io
import json
import tempfile
import unittest
import urllib.error
import urllib.parse
from pathlib import Path
from unittest import mock

import fetch_prices as fp

D1, D2, D3, D4 = "20261005", "20261006", "20261007", "20261008"  # 월~목


def row(date, code, close, vs, name=None, market="KOSPI", rate="0.00"):
    return {
        "basDt": date,
        "srtnCd": code,
        "itmsNm": name or f"종목{code}",
        "mrktCtg": market,
        "clpr": str(close),
        "vs": str(vs),
        "fltRt": rate,
    }


def codes(n=20):
    return [f"{i:06d}" for i in range(1, n + 1)]


class Market:
    """날짜별 {코드: 종가}에서 대비(vs)를 직전 날짜 기준으로 만들어 주는 가짜 원천."""

    def __init__(self, days, bases=None):
        self.days = days  # {날짜: {코드: 종가}}
        self.bases = bases or {}  # {(날짜, 코드): 조정 기준가} — 분할 등
        self.calls = []

    def __call__(self, date):
        self.calls.append(date)
        if date not in self.days:
            return []
        dates = sorted(d for d in self.days if d < date)
        prev = self.days[dates[-1]] if dates else {}
        rows = []
        for code, close in self.days[date].items():
            base = self.bases.get((date, code), prev.get(code, close))
            rows.append(row(date, code, close, close - base))
        return rows


def flat(prices):
    return {code: price for code, price in prices}


class TargetDatesTest(unittest.TestCase):
    def test_missing_weekdays_and_recheck(self):
        today = dt.date(2026, 10, 8)  # 목
        existing = ["20260930", "20261001", "20261005"]
        targets = fp.target_dates(existing, today, days=7, recheck=2)
        # 10/1~10/7 중 평일: 1(있음), 2, 5(있음), 6, 7 / 다시 받기: 10/1, 10/5 / 오늘 제외
        self.assertEqual(targets, ["20261001", "20261002", "20261005", "20261006", "20261007"])

    def test_no_recheck(self):
        targets = fp.target_dates(["20261007"], dt.date(2026, 10, 8), days=1, recheck=0)
        self.assertEqual(targets, [])


class ParseBodyTest(unittest.TestCase):
    def body(self, items, total=None, code="00"):
        return json.dumps(
            {
                "response": {
                    "header": {"resultCode": code, "resultMsg": "NORMAL SERVICE."},
                    "body": {"items": items, "totalCount": total},
                }
            }
        ).encode()

    def test_items_list_single_and_empty(self):
        self.assertEqual(len(fp.items_of(fp.parse_body(self.body({"item": [{}, {}]})))), 2)
        self.assertEqual(len(fp.items_of(fp.parse_body(self.body({"item": {"a": 1}})))), 1)
        self.assertEqual(fp.items_of(fp.parse_body(self.body(""))), [])

    def test_error_code(self):
        with self.assertRaisesRegex(fp.CollectError, "API 오류 30"):
            fp.parse_body(self.body("", code="30"))

    def test_xml_auth_error(self):
        xml = (
            b"<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg>"
            b"<returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg>"
            b"</cmmMsgHeader></OpenAPI_ServiceResponse>"
        )
        with self.assertRaisesRegex(fp.CollectError, "SERVICE_KEY_IS_NOT_REGISTERED_ERROR"):
            fp.parse_body(xml)


class FakeHttp:
    def __init__(self, total, rows_per_page, failures=()):
        self.total = total
        self.rows_per_page = rows_per_page
        self.failures = list(failures)
        self.urls = []

    def __call__(self, url):
        self.urls.append(url)
        if self.failures:
            raise self.failures.pop(0)
        query = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        page = int(query["pageNo"][0])
        size = int(query["numOfRows"][0])
        start = (page - 1) * size
        count = max(0, min(size, self.rows_per_page, self.total - start))
        items = [row("20261008", f"{start + i + 1:06d}", 1000, 0) for i in range(count)]
        body = {"items": {"item": items}, "totalCount": self.total}
        return json.dumps({"response": {"header": {"resultCode": "00"}, "body": body}}).encode()


class DataGoKrTest(unittest.TestCase):
    KEY = "abc+/=def"

    def test_pages_until_total(self):
        http = FakeHttp(total=5, rows_per_page=2)
        with mock.patch.object(fp, "PAGE_SIZE", 2):
            rows = fp.DataGoKr(self.KEY, get=http).quotes("20261008")
        self.assertEqual(len(rows), 5)
        self.assertEqual(len(http.urls), 3)
        self.assertIn("serviceKey=abc%2B%2F%3Ddef", http.urls[0])

    def test_short_page_is_error(self):
        http = FakeHttp(total=5, rows_per_page=1)
        with (
            mock.patch.object(fp, "PAGE_SIZE", 2),
            self.assertRaisesRegex(fp.CollectError, "totalCount"),
        ):
            fp.DataGoKr(self.KEY, get=http).quotes("20261008")

    def test_retries_server_errors(self):
        error = urllib.error.HTTPError("u", 503, "busy", {}, None)
        http = FakeHttp(total=1, rows_per_page=1, failures=[error])
        sleeps = []
        rows = fp.DataGoKr(self.KEY, get=http, sleep=sleeps.append).quotes("20261008")
        self.assertEqual(len(rows), 1)
        self.assertEqual(sleeps, [2])

    def test_client_error_is_not_retried_and_key_is_hidden(self):
        error = urllib.error.HTTPError("u", 401, "no", {}, None)
        http = FakeHttp(total=1, rows_per_page=1, failures=[error, error])
        with self.assertRaises(fp.CollectError) as caught:
            fp.DataGoKr(self.KEY, get=http, sleep=lambda _: None).quotes("20261008")
        message = str(caught.exception)
        self.assertIn("HTTP 401", message)
        self.assertNotIn("abc", message)
        self.assertEqual(len(http.urls), 1)

    def test_gateway_json_error(self):
        body = json.dumps(
            {
                "OpenAPI_ServiceResponse": {
                    "cmmMsgHeader": {
                        "errMsg": "SERVICE_KEY_IS_NOT_REGISTERED_ERROR",
                        "returnAuthMsg": "등록되지 않은 서비스키",
                    }
                }
            }
        ).encode()
        with self.assertRaisesRegex(fp.CollectError, "SERVICE_KEY_IS_NOT_REGISTERED_ERROR"):
            fp.parse_body(body)

    def test_key_is_hidden_even_when_cut(self):
        body = ("x" * 190 + "abc+/=def" * 3).encode()
        error = urllib.error.HTTPError("u", 403, "Forbidden", {}, io.BytesIO(body))
        http = FakeHttp(total=1, rows_per_page=1, failures=[error])
        with self.assertRaises(fp.CollectError) as caught:
            fp.DataGoKr(self.KEY, get=http, sleep=lambda _: None).quotes("20261008")
        self.assertNotIn("abc", str(caught.exception))

    def test_incomplete_read_is_retried(self):
        http = FakeHttp(total=1, rows_per_page=1, failures=[http_client.IncompleteRead(b"")])
        sleeps = []
        fp.DataGoKr(self.KEY, get=http, sleep=sleeps.append).quotes("20261008")
        self.assertEqual(sleeps, [2])

    def test_encoding_key_is_not_double_encoded(self):
        http = FakeHttp(total=1, rows_per_page=1)
        fp.DataGoKr(" abc%2B%2F%3Ddef ", get=http).quotes("20261008")
        self.assertIn("serviceKey=abc%2B%2F%3Ddef&", http.urls[0])
        self.assertFalse(fp.looks_encoded(self.KEY))

    def test_http_error_body_is_reported_without_key(self):
        body = (
            b"<OpenAPI_ServiceResponse><cmmMsgHeader>"
            b"<returnAuthMsg>SERVICE_ACCESS_DENIED_ERROR</returnAuthMsg>"
            b"<note>serviceKey=abc+/=def</note></cmmMsgHeader></OpenAPI_ServiceResponse>"
        )
        error = urllib.error.HTTPError("u", 403, "Forbidden", {}, io.BytesIO(body))
        http = FakeHttp(total=1, rows_per_page=1, failures=[error])
        with self.assertRaises(fp.CollectError) as caught:
            fp.DataGoKr(self.KEY, get=http, sleep=lambda _: None).quotes("20261008")
        message = str(caught.exception)
        self.assertIn("HTTP 403 SERVICE_ACCESS_DENIED_ERROR", message)
        self.assertNotIn("abc", message)


class CollectTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def run_collect(self, source, targets):
        store = fp.Store(self.root)
        report = fp.collect(store, source, targets, log=lambda _: None)
        store.save()
        return report

    def load(self, name):
        return json.loads((self.root / name).read_text("utf-8"))

    def snapshot(self):
        return {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob("*.json")}

    def test_writes_deterministic_files_and_is_idempotent(self):
        market = Market({D1: {"000001": 1000, "00001K": 500}, D2: {"000001": 1010, "00001K": 505}})
        report = self.run_collect(market, [D1, D2])
        self.assertIsNone(report.error)
        self.assertEqual(self.load("index.json"), {"dates": [D1, D2], "v": 1})
        self.assertEqual(
            (self.root / "close" / f"{D2}.json").read_bytes(), b'{"000001":1010,"00001K":505}\n'
        )
        self.assertEqual(self.load("stocks.json")["date"], D2)
        self.assertEqual(
            self.load("stocks.json")["items"][0], ["000001", "종목000001", "KOSPI", 1010, 0.0]
        )
        self.assertEqual(self.load("adjust.json"), {})
        before = self.snapshot()
        self.run_collect(market, [D1, D2])
        self.assertEqual(self.snapshot(), before)

    def test_records_split_event(self):
        prices = {code: 10000 for code in codes()}
        split = {**prices, "000001": 2100}
        market = Market({D1: prices, D2: split}, bases={(D2, "000001"): 2000})
        report = self.run_collect(market, [D1, D2])
        self.assertIsNone(report.error)
        self.assertEqual(self.load("adjust.json"), {"000001": [[D2, 2000, 10000]]})

    def test_missing_day_trips_safety_and_stops(self):
        # D2 자료가 빠진 채 D3를 받으면 거의 전 종목의 기준가(D2 종가)가 D1 종가와 다르다
        d1 = {code: 10000 for code in codes()}
        d2 = {code: 10100 + i for i, code in enumerate(codes())}
        d3 = {code: 10200 for code in codes()}
        full = Market({D1: d1, D2: d2, D3: d3, D4: d3})
        gap = Market({D1: d1, D3: d3, D4: d3}, bases={(D3, c): d2[c] for c in codes()})
        report = self.run_collect(gap, [D1, D2, D3, D4])
        self.assertIn("조정 이벤트", report.error)
        self.assertEqual(self.load("index.json")["dates"], [D1])
        self.assertNotIn(D4, gap.calls)
        # 빠졌던 날이 나중에 들어오면 정상 처리된다
        report = self.run_collect(full, [D2, D3, D4])
        self.assertIsNone(report.error)
        self.assertEqual(self.load("index.json")["dates"], [D1, D2, D3, D4])
        self.assertEqual(self.load("adjust.json"), {})

    def test_count_drop_is_error(self):
        d1 = {code: 1000 for code in codes()}
        d2 = {code: 1000 for code in codes()[:18]}  # 10% 감소
        report = self.run_collect(Market({D1: d1, D2: d2}), [D1, D2])
        self.assertIn("5%", report.error)
        self.assertEqual(self.load("index.json")["dates"], [D1])

    def test_empty_day(self):
        market = Market({D1: {"000001": 1000}})
        report = self.run_collect(market, [D1, D2])
        self.assertEqual(report.empty, [D2])
        # 이미 있는 날짜가 0건으로 오면 유지한다
        report = self.run_collect(Market({}), [D1])
        self.assertEqual(report.kept, [D1])
        self.assertTrue((self.root / "close" / f"{D1}.json").exists())
        self.assertEqual(self.load("index.json")["dates"], [D1])

    def test_inactive_and_reappearance(self):
        d1 = {code: 1000 for code in codes()}
        d2 = {code: 1000 for code in codes() if code != "000005"}
        d3 = {**d2, "000005": 900}
        # 재등장한 날의 기준가가 마지막 종가(1000)와 같으면 이벤트가 아니다
        market = Market({D1: d1, D2: d2, D3: d3}, bases={(D3, "000005"): 1000})
        self.run_collect(market, [D1, D2])
        self.assertEqual(self.load("inactive.json"), {"000005": ["종목000005", "KOSPI", D1, 1000]})
        self.run_collect(market, [D3])
        self.assertEqual(self.load("inactive.json"), {})
        self.assertEqual(self.load("adjust.json"), {})

    def test_reappearance_with_adjusted_base_is_event(self):
        d1 = {code: 1000 for code in codes()}
        d2 = {code: 1000 for code in codes() if code != "000005"}
        d3 = {**d2, "000005": 210}
        market = Market({D1: d1, D2: d2, D3: d3}, bases={(D3, "000005"): 200})
        self.run_collect(market, [D1, D2, D3])
        self.assertEqual(self.load("adjust.json"), {"000005": [[D3, 200, 1000]]})

    def test_reappearance_event_survives_recheck(self):
        d1 = {code: 1000 for code in codes()}
        d2 = {code: 1000 for code in codes() if code != "000005"}
        d3 = {**d2, "000005": 210}
        market = Market({D1: d1, D2: d2, D3: d3}, bases={(D3, "000005"): 200})
        self.run_collect(market, [D1, D2, D3])
        report = self.run_collect(market, [D2, D3])  # 정기 실행의 재확인
        self.assertEqual(self.load("adjust.json"), {"000005": [[D3, 200, 1000]]})
        self.assertEqual(report.events, [])  # 이미 있던 이벤트는 새 이벤트로 보고하지 않는다

    def test_new_listing_has_no_event_and_keeps_none(self):
        d1 = {code: 1000 for code in codes()}
        d2 = {**d1, "999999": 5000}
        market = Market({D1: d1, D2: d2}, bases={(D2, "999999"): 4000})
        self.run_collect(market, [D1, D2])
        self.assertEqual(self.load("adjust.json"), {})

    def test_corrected_latest_drops_code_into_inactive(self):
        d1 = {code: 1000 for code in codes()}
        d2 = {code: 1000 for code in codes() if code != "000007"}
        d3 = {**d2, "000007": 1100}
        market = Market({D1: d1, D2: d2, D3: d3})
        self.run_collect(market, [D1, D2, D3])
        market.days[D3] = d2  # D3 정정: 000007이 다시 빠짐
        self.run_collect(market, [D3])
        self.assertEqual(self.load("inactive.json"), {"000007": ["종목000007", "KOSPI", D1, 1000]})

    def test_failed_refetch_is_retried_next_run(self):
        d1 = {code: 1000 for code in codes()}
        d2 = {code: 1100 for code in codes()}
        d3 = {code: 1100 for code in codes()}
        store = fp.Store(self.root)
        store.set_close(D1, d1)
        store.set_close(D3, d3)
        store.save()

        def flaky(date):
            if date == D3:
                raise fp.CollectError("네트워크 오류")
            return Market({D1: d1, D2: d2, D3: d3})(date)

        report = self.run_collect(flaky, [D2])
        self.assertIn("네트워크", report.error)
        self.assertEqual(self.load("index.json")["pending"], [D3])
        market = Market({D1: d1, D2: d2, D3: d3})
        report = self.run_collect(market, [])
        self.assertIsNone(report.error)
        self.assertEqual(market.calls, [D3])
        self.assertNotIn("pending", self.load("index.json"))

    def test_non_positive_base_is_not_an_event(self):
        d1 = {code: 1000 for code in codes()}
        market = Market({D1: d1, D2: d1}, bases={(D2, "000001"): 0})
        report = self.run_collect(market, [D1, D2])
        self.assertEqual(self.load("adjust.json"), {})
        self.assertTrue(any("조정 기준가가 0" in w for w in report.warnings))

    def test_inserted_day_refetches_next_day(self):
        d1 = {code: 1000 for code in codes()}
        d2 = {code: 1100 for code in codes()}
        d3 = {code: 1100 for code in codes()}
        # D2 없이 D1, D3만 있던 상태(D3의 이벤트는 D1 기준으로 잘못 계산된 상태)를 만든다
        store = fp.Store(self.root)
        store.set_close(D1, d1)
        store.set_close(D3, d3)
        store.set_events(D3, [("000001", 1100, 1000)])
        store.stocks = {"date": D3, "items": [[c, f"종목{c}", "KOSPI", 1100, 0.0] for c in codes()]}
        store.save()
        market = Market({D1: d1, D2: d2, D3: d3})
        report = self.run_collect(market, [D2])
        self.assertIsNone(report.error)
        self.assertEqual(market.calls, [D2, D3])
        self.assertEqual(self.load("adjust.json"), {})
        self.assertEqual(self.load("stocks.json")["date"], D3)

    def test_recheck_of_latest_updates_stocks(self):
        market = Market({D1: {"000001": 1000}, D2: {"000001": 1010}})
        self.run_collect(market, [D1, D2])
        market.days[D2] = {"000001": 1020}
        self.run_collect(market, [D2])
        self.assertEqual(self.load("stocks.json")["items"][0][3], 1020)
        self.assertEqual(self.load(f"close/{D2}.json"), {"000001": 1020})

    def test_invalid_rows(self):
        cases = [
            ([row(D2, "000001", 1, 0)], "다른 날짜"),
            ([row(D1, "A00001", 1, 0), row(D1, "a00001", 1, 0)], "단축코드 형식"),
            ([row(D1, "000001", 1, 0), row(D1, "000001", 1, 0)], "중복"),
            ([row(D1, "000001", "1,000", 0)], "형식 오류"),
        ]
        for rows, message in cases:
            with self.subTest(message), self.assertRaisesRegex(fp.CollectError, message):
                fp.to_quotes(D1, rows)

    def test_zero_close_is_skipped(self):
        quotes, warnings = fp.to_quotes(D1, [row(D1, "000001", 0, 0), row(D1, "000002", 10, 0)])
        self.assertEqual(list(quotes), ["000002"])
        self.assertIn("000001", warnings[0])


class HolidayTest(unittest.TestCase):
    def test_krx_closures(self):
        public = {"20261009": "한글날", "20261003": "개천절"}  # 10/3은 토요일
        closures = fp.krx_closures(2026, public)
        self.assertEqual(closures["20261009"], "한글날")
        self.assertNotIn("20261003", closures)
        self.assertEqual(closures["20260501"], "근로자의 날")
        self.assertEqual(closures["20261231"], "연말 휴장일")

    def test_year_end_moves_back_over_weekend(self):
        self.assertIn("20221230", fp.krx_closures(2022, {}))  # 12/31 토
        self.assertIn("20231229", fp.krx_closures(2023, {}))  # 12/31 일

    def test_fetch_holidays_keeps_only_holidays(self):
        def get(url):
            query = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            self.assertEqual(query["solYear"], ["2026"])
            items = [
                {"locdate": 20261009, "dateName": "한글날", "isHoliday": "Y"},
                {"locdate": 20261008, "dateName": "기념일", "isHoliday": "N"},
            ]
            body = {"items": {"item": items}, "totalCount": len(items)}
            return json.dumps({"response": {"header": {"resultCode": "00"}, "body": body}}).encode()

        self.assertEqual(fp.fetch_holidays(fp.DataGoKr("k", get=get), 2026), {"20261009": "한글날"})


class MainTest(unittest.TestCase):
    def test_sample_mode(self):
        with tempfile.TemporaryDirectory() as tmp:
            args = ["--sample", "--out", tmp, "--today", "20261008", "--days", "30"]
            with mock.patch("builtins.print"):
                self.assertEqual(fp.main(args), 0)
            root = Path(tmp)
            first = {p: p.read_bytes() for p in root.rglob("*.json")}
            self.assertEqual(
                list(json.loads((root / "adjust.json").read_text())), [fp.SAMPLE_SPLIT]
            )
            self.assertEqual(
                list(json.loads((root / "inactive.json").read_text())), [fp.SAMPLE_DROP]
            )
            self.assertIn("가짜 휴일", json.loads((root / "holidays.json").read_text()).values())
            with mock.patch("builtins.print"):
                self.assertEqual(fp.main(args), 0)
            self.assertEqual({p: p.read_bytes() for p in root.rglob("*.json")}, first)

    def test_sample_refuses_site_data(self):
        with mock.patch("sys.stderr"):
            self.assertEqual(fp.main(["--sample", "--out", str(fp.DEFAULT_OUT)]), 2)

    def test_requires_key(self):
        with mock.patch.dict("os.environ", {}, clear=True), mock.patch("sys.stderr"):
            self.assertEqual(fp.main(["--out", "unused"]), 2)


if __name__ == "__main__":
    unittest.main()


class BackfillTest(unittest.TestCase):
    """과거 백필: 최신 달부터 한 달씩, 한 달은 다 받았을 때만 쓴다."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        # 2026-10-05(월)부터 있는 저장소
        days = {}
        for i, day in enumerate(fp.weekdays(dt.date(2026, 8, 3), dt.date(2026, 10, 9))):
            days[day] = {c: 1000 + i for c in codes()}
        self.market = Market(days)
        store = fp.Store(self.root)
        fp.collect(store, self.market, [d for d in days if d >= "20261005"], log=lambda _: None)
        self.market.calls.clear()

    def tearDown(self):
        self.tmp.cleanup()

    def test_fills_newest_month_first_and_records_cursor(self):
        store = fp.Store(self.root)
        report = fp.backfill(store, self.market, log=lambda _: None)
        self.assertIsNone(report.error)
        self.assertEqual(store.dates[0], "20260803")
        # 2026-10-05의 직전 종가가 생겨 다시 받았고, 가짜 이벤트가 생기지 않았다
        self.assertIn("20261005", self.market.calls)
        self.assertEqual(fp.Store(self.root).adjust, {})
        self.assertEqual(fp.Store(self.root).history_start, None)
        self.assertEqual(fp.Store(self.root).backfill_before, "20251005")

    def test_failed_month_writes_nothing_of_that_month(self):
        def flaky(date):
            if date == "20260820":
                raise fp.CollectError("시간 초과")
            return self.market(date)

        store = fp.Store(self.root)
        report = fp.backfill(store, flaky, log=lambda _: None)
        self.assertIn("202608", report.error)
        saved = fp.Store(self.root)
        self.assertEqual(saved.dates[0], "20260901")  # 9월은 다 썼고 8월은 하나도 안 씀
        self.assertEqual(saved.backfill_before, "20260901")
        self.assertEqual(saved.pending, set())
        # 다음 실행은 8월부터 다시
        report = fp.backfill(saved, self.market, log=lambda _: None)
        self.assertIsNone(report.error)
        self.assertEqual(fp.Store(self.root).dates[0], "20260803")

    def test_empty_year_marks_history_start(self):
        store = fp.Store(self.root)
        fp.backfill(store, self.market, log=lambda _: None)  # 8월까지 채움, 커서는 1년 앞
        store = fp.Store(self.root)
        store.backfill_before = "20260803"
        store.save()
        fp.backfill(fp.Store(self.root), self.market, log=lambda _: None)  # 그 앞 1년은 비어 있다
        saved = fp.Store(self.root)
        self.assertEqual(saved.history_start, "20260803")
        self.assertIsNone(saved.backfill_before)
        calls = len(self.market.calls)
        fp.backfill(saved, self.market, log=lambda _: None)
        self.assertEqual(len(self.market.calls), calls)  # 더는 부르지 않는다
