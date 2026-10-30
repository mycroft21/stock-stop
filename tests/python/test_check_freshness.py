import datetime as dt
import unittest

from check_freshness import check, expected_date
from fetch_prices import KST

HOLIDAYS = {"20261009": "한글날", "20261231": "연말 휴장일", "20270101": "1월1일"}


def at(text: str) -> dt.datetime:
    return dt.datetime.fromisoformat(text).replace(tzinfo=KST)


class ExpectedDateTest(unittest.TestCase):
    def test_monday_expects_friday(self):
        self.assertEqual(expected_date(dt.date(2026, 10, 26), HOLIDAYS), dt.date(2026, 10, 23))

    def test_after_holiday(self):
        self.assertEqual(expected_date(dt.date(2026, 10, 12), HOLIDAYS), dt.date(2026, 10, 8))

    def test_jan_2_after_year_end_closing(self):
        self.assertEqual(expected_date(dt.date(2027, 1, 4), HOLIDAYS), dt.date(2026, 12, 30))


class CheckTest(unittest.TestCase):
    def test_missing_only_in_windows(self):
        dates = ["20261027"]
        self.assertEqual(check(at("2026-10-29T14:39"), dates, dates, HOLIDAYS), [])
        self.assertEqual(len(check(at("2026-10-29T14:40"), dates, dates, HOLIDAYS)), 1)
        self.assertEqual(len(check(at("2026-10-29T15:30"), dates, dates, HOLIDAYS)), 1)
        self.assertEqual(check(at("2026-10-29T16:00"), dates, dates, HOLIDAYS), [])
        self.assertEqual(len(check(at("2026-10-29T19:00"), dates, dates, HOLIDAYS)), 1)

    def test_present_is_ok(self):
        dates = ["20261028"]
        self.assertEqual(check(at("2026-10-29T14:45"), dates, dates, HOLIDAYS), [])

    def test_late_when_newly_committed_after_15(self):
        before, after = ["20261027"], ["20261027", "20261028"]
        self.assertEqual(check(at("2026-10-29T14:59"), before, after, HOLIDAYS), [])
        self.assertEqual(len(check(at("2026-10-29T15:00"), before, after, HOLIDAYS)), 1)
        msgs = check(at("2026-10-29T19:30"), before, after, HOLIDAYS)
        self.assertEqual(msgs, ["늦게 들어옴: 20261028, 19:30"])

    def test_holiday_and_weekend_skip(self):
        self.assertEqual(check(at("2026-10-09T19:00"), [], [], HOLIDAYS), [])
        self.assertEqual(check(at("2026-10-31T19:00"), [], [], HOLIDAYS), [])

    def test_fetch_failure_rules(self):
        dates = ["20261028"]
        early = at("2026-10-29T13:15")
        quiet = check(early, dates, dates, HOLIDAYS, fetch_failed=True, source="server")
        self.assertEqual(quiet, [])
        self.assertEqual(len(check(early, dates, dates, HOLIDAYS, fetch_failed=True)), 1)
        late = at("2026-10-29T14:45")
        self.assertEqual(
            len(check(late, dates, dates, HOLIDAYS, fetch_failed=True, source="server")), 1
        )

    def test_utc_input_is_converted(self):
        dates = ["20261027"]
        utc = dt.datetime(2026, 10, 29, 5, 45, tzinfo=dt.UTC)  # 14:45 KST
        self.assertEqual(len(check(utc, dates, dates, HOLIDAYS)), 1)


if __name__ == "__main__":
    unittest.main()
