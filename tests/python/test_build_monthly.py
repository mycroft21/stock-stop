import json
import tempfile
import unittest
from pathlib import Path

import build_monthly as bm
import fetch_prices as fp


class BuildMonthlyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.live = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, rel, obj):
        fp.write_if_changed(self.live / rel, obj)

    def read(self, code):
        return json.loads((self.live / "monthly" / f"{code}.json").read_text())

    def test_first_trading_day_of_each_month_across_history_and_live(self):
        # 과거: 9월(1일, 2일) / 정기 수집: 9월 28일부터. 9월 첫 거래일은 과거 쪽 9월 1일
        self.put(
            "history/index.json",
            {
                "v": 1,
                "dates": ["20260801", "20260803", "20260901", "20260902", "20260928"],
                "live_first": "20260928",
            },
        )
        for d, p in [
            ("20260801", 100),
            ("20260803", 101),
            ("20260901", 110),
            ("20260902", 111),
            ("20260928", 999),
        ]:
            self.put(f"history/close/{d}.json", {"000001": p})
        self.put("index.json", {"v": 1, "dates": ["20260928", "20261001", "20261002"]})
        self.put("close/20260928.json", {"000001": 120})
        self.put("close/20261001.json", {"000001": 130, "000002": 50})
        self.put("close/20261002.json", {"000001": 131})
        self.assertEqual(bm.build(self.live), 2)
        self.assertEqual(
            self.read("000001"),
            {"v": 1, "m": [["20260801", 100], ["20260901", 110], ["20261001", 130]]},
        )
        self.assertEqual(self.read("000002"), {"v": 1, "m": [["20261001", 50]]})
        self.assertEqual(bm.build(self.live), 0)  # 다시 만들어도 바뀌지 않는다

    def test_without_history(self):
        self.put("index.json", {"v": 1, "dates": ["20261001", "20261102"]})
        self.put("close/20261001.json", {"000001": 130})
        self.put("close/20261102.json", {"000001": 140})
        bm.build(self.live)
        self.assertEqual(self.read("000001")["m"], [["20261001", 130], ["20261102", 140]])

    def test_keeps_files_of_codes_no_longer_listed(self):
        self.put("index.json", {"v": 1, "dates": ["20261001"]})
        self.put("close/20261001.json", {"000001": 130})
        self.put("monthly/000009.json", {"v": 1, "m": [["20200102", 1]]})
        bm.build(self.live)
        self.assertTrue((self.live / "monthly" / "000009.json").exists())


if __name__ == "__main__":
    unittest.main()
