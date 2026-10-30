import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

import backfill_history as bh
import fetch_prices as fp

CODES = [f"{i:06d}" for i in range(1, 21)]
QUIET = {"log": lambda _: None}


class RealMarket:
    """매일 가격이 바뀌는 가짜 시장. vs는 그 종목의 실제 직전 거래일 대비다.

    holes: API가 0건을 주는 거래일(자료 구멍). fail: 받기 오류가 나는 날짜.
    splits: {날짜: {코드: 조정 기준가}}, absent: {날짜: {코드}} 그날 목록에 없는 종목.
    """

    def __init__(self, trading, holes=(), fail=(), splits=None, absent=None):
        self.trading = sorted(trading)
        self.holes = set(holes)
        self.fail = set(fail)
        self.splits = splits or {}
        self.absent = absent or {}
        self.calls = []

    def price(self, day, code):
        return 1000 + self.trading.index(day) * 3 + int(code)

    def listed(self, day, code):
        return code not in self.absent.get(day, set())

    def __call__(self, date):
        self.calls.append(date)
        if date in self.fail:
            raise fp.CollectError("시간 초과")
        if date not in self.trading or date in self.holes:
            return []
        i = self.trading.index(date)
        rows = []
        for code in CODES:
            if not self.listed(date, code):
                continue
            close = self.price(date, code)
            prevs = [d for d in self.trading[:i] if self.listed(d, code)]
            default = self.price(prevs[-1], code) if prevs else close
            base = self.splits.get(date, {}).get(code, default)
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


class BackfillTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.live = Path(self.tmp.name)
        days = fp.weekdays(dt.date(2026, 6, 1), dt.date(2026, 10, 9))
        self.market = RealMarket(days)
        self.live_first = "20261005"
        store = fp.Store(self.live)
        fp.collect(store, self.market, [d for d in days if d >= self.live_first], **QUIET)
        self.live_before = {p.name: p.read_bytes() for p in self.live.glob("*.json")}
        self.market.calls.clear()

    def tearDown(self):
        self.tmp.cleanup()

    def history(self):
        return bh.History(self.live / "history")

    def run_once(self, source=None):
        return bh.run(self.history(), self.live, source or self.market, **QUIET)

    def run_until_done(self, limit=6):
        for _ in range(limit):
            if self.run_once().done:
                return

    def assert_live_untouched(self):
        after = {p.name: p.read_bytes() for p in self.live.glob("*.json")}
        self.assertEqual(after, self.live_before)

    def test_fills_and_links_to_live_first_date(self):
        report = self.run_once()
        self.assertIsNone(report.error)
        h = self.history()
        self.assertEqual(h.dates[0], "20260601")
        self.assertEqual(h.dates[-1], "20261002")
        self.assertEqual(h.live_first, self.live_first)
        self.assertEqual(h.adjust, {})  # 가격이 매일 바뀌어도 이벤트는 없다(경계 포함)
        self.assert_live_untouched()

    def test_split_in_history_and_at_boundary(self):
        self.market.splits = {"20260715": {"000003": 200}, self.live_first: {"000004": 300}}
        self.run_once()
        adj = self.history().adjust
        self.assertEqual(adj["000003"][0][:2], ["20260715", 200])
        self.assertEqual(adj["000004"][0][:2], [self.live_first, 300])
        split = json.loads((self.live / "history" / "adjust" / "0.json").read_text())
        self.assertEqual(split, adj)
        self.assert_live_untouched()

    def test_split_files_written_even_when_stopped(self):
        self.market.splits = {"20260715": {"000003": 200}}
        self.run_once()
        split_dir = self.live / "history" / "adjust"
        for p in split_dir.iterdir():
            p.unlink()
        h = self.history()
        h.stop("no_data")
        h.save_index()
        self.run_once()
        split = json.loads((split_dir / "0.json").read_text())
        self.assertEqual(split, self.history().adjust)

    def test_code_missing_previous_day_uses_last_seen_close(self):
        self.market.absent = {"20260714": {"000003"}}
        self.market.splits = {"20260715": {"000003": 200}}
        self.run_once()
        self.assertEqual(self.history().adjust["000003"][0][:2], ["20260715", 200])

    def test_code_first_seen_at_month_start_resolved_by_older_month(self):
        # 000005가 7월 1일 이전 이틀 동안 목록에 없다가 7월 1일 분할하며 돌아온다
        self.market.absent = {"20260629": {"000005"}, "20260630": {"000005"}}
        self.market.splits = {"20260701": {"000005": 250}}
        self.run_once()
        self.assertEqual(self.history().adjust["000005"][0][:2], ["20260701", 250])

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

    def test_boundary_refetch_failure_is_a_fetch_failure(self):
        for _ in range(4):
            self.market.fail = {self.live_first}
            report = self.run_once()
            self.assertIn("받기 실패", report.error)
        h = self.history()
        self.assertIsNone(h.history_start)  # 받기 실패는 몇 번이 나도 멈추지 않는다
        self.assertEqual(h.failures, {})
        self.market.fail = set()
        self.run_once()
        self.assertEqual(self.history().dates[0], "20260601")

    def test_boundary_returning_zero_rows_is_retried(self):
        self.market.holes = {self.live_first}
        report = self.run_once()
        self.assertIn("0건", report.error)
        self.assertIsNone(self.history().history_start)

    def test_api_hole_fails_validation_then_gives_up_after_three_runs(self):
        self.market.holes = {"20260831"}
        report = self.run_once()
        self.assertIn("202608", report.error)
        h = self.history()
        self.assertEqual(h.dates[0], "20260901")
        self.assertEqual(h.failures, {"202608": 1})
        self.run_once()
        self.run_once()
        h = self.history()
        self.assertEqual((h.history_start, h.stop_reason), ("20260901", "gave_up"))
        calls = len(self.market.calls)
        self.run_once()
        self.assertEqual(len(self.market.calls), calls)
        self.assert_live_untouched()

    def test_one_night_empty_month_does_not_stop(self):
        def flaky_empty(date):
            return [] if date.startswith("202608") else self.market(date)

        report = bh.run(self.history(), self.live, flaky_empty, **QUIET)
        self.assertFalse(report.done)
        self.assertEqual(self.history().empty_checks, {"202608": 1})
        self.run_once()  # 다음 날 밤에는 8월이 온다
        h = self.history()
        self.assertEqual(h.dates[0], "20260601")
        self.assertNotIn("202608", h.empty_checks)  # 8월 확인 기록은 지워지고, 그 아래 5월을 센다

    def test_empty_month_confirmed_three_times_marks_history_start(self):
        self.run_until_done()
        h = self.history()
        self.assertEqual((h.history_start, h.stop_reason), ("20260601", "no_data"))
        self.assertIsNone(h.backfill_before)

    def test_partial_chunk_of_only_holidays_does_not_stop(self):
        # 위쪽 경계가 3일인 달: 그 앞 평일(1일)이 휴장이라 0건인 잘린 구간
        live_days = [d for d in self.market.trading if d >= "20260803"]
        self.market.holes = {"20260803"}
        h = self.history()
        h.live_first = "20260804"
        h.save_index()
        report = bh.run(self.history(), self.live, self.market, **QUIET)
        self.assertFalse(report.done)
        self.assertTrue(live_days)

    def test_reset_clears_stop(self):
        self.run_until_done()
        self.assertEqual(bh.main(["--live", str(self.live), "--reset"]), 0)
        h = self.history()
        self.assertIsNone(h.history_start)
        self.assertEqual(h.dates[0], "20260601")

    def test_no_data_error_code_is_empty(self):
        def nodata(date):
            raise fp.CollectError("API 오류 03: NODATA_ERROR")

        self.assertEqual(bh.no_data_as_empty(nodata)("20090101"), [])

    def test_month_chunks_start_on_first_day(self):
        chunks = bh.month_chunks(dt.date(2024, 3, 15), 3)
        self.assertEqual(
            chunks,
            [
                (dt.date(2024, 3, 1), dt.date(2024, 3, 15)),
                (dt.date(2024, 2, 1), dt.date(2024, 3, 1)),
                (dt.date(2024, 1, 1), dt.date(2024, 2, 1)),
            ],
        )

    def test_index_is_deterministic(self):
        self.run_once()
        index = json.loads((self.live / "history" / "index.json").read_text())
        self.assertEqual(list(index), sorted(index))


if __name__ == "__main__":
    unittest.main()
