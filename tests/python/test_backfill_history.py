import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

import backfill_history as bh
import fetch_prices as fp

CODES = [f"{i:06d}" for i in range(1, 21)]


class RealMarket:
    """매일 가격이 바뀌는 가짜 시장. vs는 실제 직전 거래일 대비다.

    trading: 실제 거래일 목록. holes: API가 0건을 주는 거래일(자료 구멍).
    fail: 받기 오류가 나는 날짜. splits: {날짜: {코드: 조정 기준가}}
    """

    def __init__(self, trading, holes=(), fail=(), splits=None):
        self.trading = sorted(trading)
        self.holes = set(holes)
        self.fail = set(fail)
        self.splits = splits or {}
        self.calls = []

    def price(self, day, code):
        i = self.trading.index(day)
        return 1000 + i * 3 + int(code)

    def __call__(self, date):
        self.calls.append(date)
        if date in self.fail:
            raise fp.CollectError("시간 초과")
        if date not in self.trading or date in self.holes:
            return []
        i = self.trading.index(date)
        prev = self.trading[i - 1] if i else None
        rows = []
        for code in CODES:
            close = self.price(date, code)
            base = self.splits.get(date, {}).get(code, self.price(prev, code) if prev else close)
            rows.append(
                {
                    "basDt": date,
                    "srtnCd": code,
                    "itmsNm": f"종목{code}",
                    "mrktCtg": "KOSPI",
                    "clpr": str(close),
                    "vs": str(close - base),
                    "fltRt": "0",
                }
            )
        return rows


def trading_days(start, end):
    return fp.weekdays(start, end)


class BackfillTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.live = Path(self.tmp.name)
        days = trading_days(dt.date(2026, 6, 1), dt.date(2026, 10, 9))
        self.market = RealMarket(days)
        self.live_first = "20261005"
        store = fp.Store(self.live)
        fp.collect(
            store, self.market, [d for d in days if d >= self.live_first], log=lambda _: None
        )
        self.live_before = {p.name: p.read_bytes() for p in self.live.glob("*.json")}
        self.market.calls.clear()

    def tearDown(self):
        self.tmp.cleanup()

    def history(self):
        return bh.History(self.live / "history")

    def run_once(self, source=None):
        return bh.run(self.history(), self.live, source or self.market, log=lambda _: None)

    def assert_live_untouched(self):
        after = {p.name: p.read_bytes() for p in self.live.glob("*.json")}
        self.assertEqual(after, self.live_before)

    def test_fills_and_links_to_live_first_date(self):
        report = self.run_once()
        self.assertIsNone(report.error)
        h = self.history()
        self.assertEqual(h.dates[0], "20260601")
        self.assertEqual(h.dates[-1], "20261002")
        # 가격이 매일 바뀌어도 이벤트는 없다(경계 날짜 포함)
        self.assertEqual(h.adjust, {})
        self.assert_live_untouched()

    def test_split_in_history_and_at_boundary(self):
        self.market.splits = {"20260715": {"000003": 200}, self.live_first: {"000004": 300}}
        self.run_once()
        adj = self.history().adjust
        self.assertEqual(adj["000003"][0][:2], ["20260715", 200])
        self.assertEqual(adj["000004"][0][:2], [self.live_first, 300])
        self.assert_live_untouched()

    def test_fetch_failure_writes_nothing_of_that_month(self):
        self.market.fail = {"20260820"}
        report = self.run_once()
        self.assertIn("202608", report.error)
        h = self.history()
        self.assertEqual(h.dates[0], "20260901")
        self.assertEqual(h.backfill_before, "20260901")
        self.market.fail = set()
        self.run_once()
        self.assertEqual(self.history().dates[0], "20260601")

    def test_api_hole_fails_validation_and_never_skips(self):
        self.market.holes = {"20260831"}  # 8월 마지막 거래일이 API에서 빠짐
        report = self.run_once()
        self.assertIn("202608", report.error)
        h = self.history()
        self.assertEqual(h.dates[0], "20260901")  # 9월까지만, 8월은 쓰지 않음
        self.assertEqual(h.failures, {"202608": 1})
        self.run_once()
        self.run_once()
        h = self.history()
        self.assertEqual(h.history_start, "20260901")  # 3번 연속 실패하면 거기서 멈춤
        calls = len(self.market.calls)
        self.run_once()
        self.assertEqual(len(self.market.calls), calls)
        self.assert_live_untouched()

    def test_empty_month_marks_history_start(self):
        self.run_once()  # 2026-06까지 채움
        h = self.history()
        self.assertEqual(h.history_start, "20260601")  # 5월이 통째로 비었다
        self.assertIsNone(h.backfill_before)

    def test_no_data_error_code_is_empty(self):
        def nodata(date):
            raise fp.CollectError("API 오류 03: NODATA_ERROR")

        self.assertEqual(bh.no_data_as_empty(nodata)("20090101"), [])

    def test_month_chunks(self):
        chunks = bh.month_chunks(dt.date(2024, 2, 10), dt.date(2024, 3, 15))
        self.assertEqual(
            chunks,
            [
                (dt.date(2024, 3, 1), dt.date(2024, 3, 15)),
                (dt.date(2024, 2, 10), dt.date(2024, 3, 1)),
            ],
        )

    def test_index_is_deterministic(self):
        self.run_once()
        index = json.loads((self.live / "history" / "index.json").read_text())
        self.assertEqual(list(index), sorted(index))


if __name__ == "__main__":
    unittest.main()
