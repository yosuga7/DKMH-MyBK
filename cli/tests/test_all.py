"""Unit and integration tests for the MyBK DKMH tool."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import MagicMock

import requests

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from models import AppSettings, ClassGroup, Course, PlanConfig, Session, load_plan
from mybk_client import (
    ActionResult,
    CourseSearchResult,
    LiveGroupInfo,
    MyBKClient,
    RegisteredCourse,
    SessionExpiredError,
    parse_dot_dk_html,
    parse_ket_qua_html,
    parse_nhom_lop_html,
    parse_search_courses_html,
)
from notifier import Notifier
from planner import generate_valid_schedules, groups_conflict, sessions_conflict
from watcher import CourseWatcher
from web_ui import create_server


class TestPlanner(unittest.TestCase):
    def test_sessions_conflict_adjacent_vs_overlapping(self) -> None:
        s1 = Session(day=2, start_period=2, end_period=4)
        s_adj = Session(day=2, start_period=5, end_period=6)
        s_touch = Session(day=2, start_period=4, end_period=6)
        self.assertFalse(sessions_conflict(s1, s_adj))
        self.assertTrue(sessions_conflict(s1, s_touch))

    def test_sessions_conflict_weeks_disjoint(self) -> None:
        s_even = Session(day=5, start_period=7, end_period=8, weeks=[2, 4, 6])
        s_odd = Session(day=5, start_period=7, end_period=8, weeks=[1, 3, 5])
        s_overlap = Session(day=5, start_period=7, end_period=8, weeks=[4, 5])
        self.assertFalse(sessions_conflict(s_even, s_odd))
        self.assertTrue(sessions_conflict(s_even, s_overlap))

    def test_multi_session_lt_bt_conflict_and_disabled_course(self) -> None:
        c1 = Course(
            course_code="CO2003",
            name="DSA",
            enabled=True,
            options=[
                ClassGroup(
                    group_code="L01",
                    priority=1,
                    sessions=[
                        Session(day=2, start_period=2, end_period=4, kind="LT"),
                        Session(day=5, start_period=7, end_period=8, weeks=[2, 4], kind="BT"),
                    ],
                )
            ],
        )
        c2 = Course(
            course_code="CO2011",
            name="Math Modeling",
            enabled=True,
            options=[
                ClassGroup(
                    group_code="L01",
                    priority=1,
                    sessions=[Session(day=5, start_period=8, end_period=9, weeks=[4, 6])],
                ),
                ClassGroup(
                    group_code="L02",
                    priority=2,
                    sessions=[Session(day=3, start_period=2, end_period=4)],
                ),
            ],
        )
        c_disabled = Course(
            course_code="CO9999",
            name="Disabled",
            enabled=False,
            options=[
                ClassGroup(
                    group_code="L01",
                    priority=1,
                    sessions=[Session(day=2, start_period=2, end_period=4)],
                )
            ],
        )

        self.assertTrue(groups_conflict(c1.options[0], c2.options[0]))
        plans = generate_valid_schedules([c1, c2, c_disabled])
        self.assertEqual(len(plans), 1)
        self.assertEqual(plans[0].score, 3)
        self.assertEqual(
            [(s["course_code"], s["group_code"]) for s in plans[0].selections],
            [("CO2003", "L01"), ("CO2011", "L02")],
        )


class TestMyBKClientAndParsers(unittest.TestCase):
    def test_parse_dot_dk_html(self) -> None:
        html = """
        <table id="tblDotDK">
          <tr onclick="getLichDangKyByDotDKId(this, 1001, 2002, false, '')">
            <td>Đợt 1 HK261</td>
          </tr>
          <tr onclick="getLichDangKyByDotDKId(this, 1003, 2004, true, 'Chưa tới lịch')">
            <td>Đợt 2 HK261</td>
          </tr>
        </table>
        """
        dots = parse_dot_dk_html(html)
        self.assertEqual(len(dots), 2)
        self.assertEqual(dots[0].dot_dk_hoc_vien_id, "1001")
        self.assertEqual(dots[0].dot_dk_id, "2002")
        self.assertFalse(dots[0].khong_dang_ky_yn)
        self.assertTrue(dots[1].khong_dang_ky_yn)
        self.assertEqual(dots[1].ly_do, "Chưa tới lịch")

    def test_parse_search_and_nhom_lop_and_ket_qua(self) -> None:
        search_html = """
        <table id="tblMonHocMoLop">
          <tr onclick="getThongTinNhomLopMonHoc(this, 555666)">
            <td>CO2003</td>
            <td>Cấu trúc dữ liệu và giải thuật</td>
          </tr>
        </table>
        """
        courses = parse_search_courses_html(search_html)
        self.assertEqual(len(courses), 1)
        self.assertEqual(courses[0].mon_hoc_id, "555666")
        self.assertEqual(courses[0].course_code, "CO2003")

        nhom_html = """
        <table id="tkbLT555666">
          <tr>
            <td>L01</td>
            <td>45/50</td>
            <td>
              <input type="button" groupkem="kem9001"
                onclick="dangKyNhomLopMonHoc(this, 9001, 555666)" value="Đăng ký"/>
            </td>
          </tr>
          <tr>
            <td>L02</td>
            <td>50/50</td>
            <td>Hết chỗ</td>
          </tr>
        </table>
        """
        groups = parse_nhom_lop_html(nhom_html)
        self.assertEqual(len(groups), 2)
        self.assertEqual(groups[0].nlmh_id, "9001")
        self.assertEqual(groups[0].group_code, "L01")
        self.assertEqual(groups[0].remaining, 5)
        self.assertEqual(groups[0].groupkem, "kem9001")
        self.assertEqual(groups[1].group_code, "L02")
        self.assertEqual(groups[1].remaining, 0)

        kq_html = """
        <table>
          <tr>
            <td>CO2003 - L01</td>
            <td><a onclick="xoaKetQuaDangKy(777888, 'CO2003')">Hủy</a></td>
          </tr>
        </table>
        """
        regs = parse_ket_qua_html(kq_html)
        self.assertEqual(len(regs), 1)
        self.assertEqual(regs[0].ketqua_id, "777888")
        self.assertEqual(regs[0].course_code, "CO2003")

    def test_dang_ky_json_and_sso_detection(self) -> None:
        client = MyBKClient(cookie="JSESSIONID=abc")
        mock_ok = MagicMock(status_code=200, text='{"code":"SUCCESS","msg":"OK"}')
        mock_err = MagicMock(status_code=200, text='{"code":"ERROR","msg":"Hết chỗ"}')
        mock_redir = MagicMock(
            status_code=302,
            headers={"Location": "https://sso.hcmut.edu.vn/cas/login"},
            text="",
        )
        mock_cas_html = MagicMock(
            status_code=200,
            text='<html><body><form id="fm1" action="/cas/login"></form></body></html>',
        )

        client.session.post = MagicMock(return_value=mock_ok)
        res_ok = client.dang_ky("9001")
        self.assertTrue(res_ok.ok)

        client.session.post = MagicMock(return_value=mock_err)
        res_err = client.dang_ky("9001")
        self.assertFalse(res_err.ok)

        client.session.post = MagicMock(return_value=mock_redir)
        with self.assertRaises(SessionExpiredError):
            client.get_ket_qua_dang_ky()

        client.session.post = MagicMock(return_value=mock_cas_html)
        with self.assertRaises(SessionExpiredError):
            client.search_mon_hoc("CO2003")


class _FakeClient:
    def __init__(self, cookie: str) -> None:
        self.cookie = cookie
        self.cycle = 0
        self.dang_ky_calls: list[str] = []
        self.confirm_calls = 0
        self.selected_dots: list[tuple[str, str]] = []
        self.expire_once = False

    def select_dot_dk(self, dot_dk_id: str, dot_dk_hoc_vien_id: str) -> ActionResult:
        self.selected_dots.append((dot_dk_id, dot_dk_hoc_vien_id))
        return ActionResult(ok=True, code="HTML", message="OK", raw="")

    def get_ket_qua_dang_ky(self) -> list[RegisteredCourse]:
        return []

    def search_mon_hoc(self, msmh: str) -> list[CourseSearchResult]:
        if msmh == "CO2003":
            return [CourseSearchResult("101", "CO2003", "DSA", "")]
        if msmh == "CO2011":
            return [CourseSearchResult("102", "CO2011", "Math", "")]
        return []

    def get_nhom_lop(self, mon_hoc_id: str) -> list[LiveGroupInfo]:
        if self.expire_once:
            self.expire_once = False
            raise SessionExpiredError("Expired")
        if mon_hoc_id == "101":
            return [
                LiveGroupInfo("9001", "101", "L01", 49, 50, 1, "", ""),
            ]
        if mon_hoc_id == "102":
            self.cycle += 1
            # Cycle 1: L02 is full (0 remaining), L01 conflicts with CO2003 L01.
            # Cycle 2: L02 opens 1 slot!
            rem_l02 = 0 if self.cycle == 1 else 1
            return [
                LiveGroupInfo("9101", "102", "L01", 40, 50, 10, "", ""),
                LiveGroupInfo("9102", "102", "L02", 50 - rem_l02, 50, rem_l02, "", ""),
            ]
        return []

    def dang_ky(self, nlmh_id: str) -> ActionResult:
        self.dang_ky_calls.append(nlmh_id)
        return ActionResult(ok=True, code="SUCCESS", message="Đã đăng ký", raw="{}")

    def xac_nhan_ket_qua(self) -> ActionResult:
        self.confirm_calls += 1
        return ActionResult(ok=True, code="SUCCESS", message="Đã xác nhận", raw="{}")


class TestWatcher(unittest.TestCase):
    def _sample_plan(self) -> PlanConfig:
        return PlanConfig(
            courses=[
                Course(
                    course_code="CO2003",
                    name="DSA",
                    options=[
                        ClassGroup(
                            group_code="L01",
                            priority=1,
                            sessions=[Session(day=2, start_period=2, end_period=4)],
                        )
                    ],
                ),
                Course(
                    course_code="CO2011",
                    name="Math",
                    options=[
                        ClassGroup(
                            group_code="L01",
                            priority=1,
                            # Conflicts with CO2003 L01 -> must be skipped!
                            sessions=[Session(day=2, start_period=3, end_period=5)],
                        ),
                        ClassGroup(
                            group_code="L02",
                            priority=2,
                            sessions=[Session(day=4, start_period=2, end_period=4)],
                        ),
                    ],
                ),
            ]
        )

    def test_multi_cycle_conflict_skip_and_confirm(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            session_file = Path(tmpdir) / "session.local.json"
            session_file.write_text('{"cookie": "JSESSIONID=init"}', encoding="utf-8")
            fake_client = _FakeClient("init")
            settings = AppSettings(
                dot_dk_id="10",
                dot_dk_hoc_vien_id="20",
                min_interval_sec=0.0,
                max_interval_sec=0.0,
                auto_confirm=True,
            )
            watcher = CourseWatcher(
                client_factory=lambda _ck: fake_client,  # type: ignore[arg-type]
                plan_config=self._sample_plan(),
                settings=settings,
                notifier=Notifier(),
                session_path=session_file,
                dry_run=False,
                sleep_fn=lambda _s: None,
            )
            completed = watcher.run()
            self.assertEqual(completed, ["CO2003", "CO2011"])
            self.assertEqual(fake_client.selected_dots, [("10", "20")])
            # CO2011 L01 (9101) was skipped due to conflict; L02 (9102) registered on cycle 2.
            self.assertEqual(fake_client.dang_ky_calls, ["9001", "9102"])
            self.assertEqual(fake_client.confirm_calls, 2)

    def test_dry_run_never_registers(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            session_file = Path(tmpdir) / "session.local.json"
            session_file.write_text('{"cookie": "JSESSIONID=init"}', encoding="utf-8")
            fake_client = _FakeClient("init")
            watcher = CourseWatcher(
                client_factory=lambda _ck: fake_client,  # type: ignore[arg-type]
                plan_config=self._sample_plan(),
                settings=AppSettings(min_interval_sec=0.0, max_interval_sec=0.0),
                notifier=Notifier(),
                session_path=session_file,
                dry_run=True,
                sleep_fn=lambda _s: None,
            )
            completed = watcher.run(max_cycles=2)
            self.assertEqual(completed, ["CO2003", "CO2011"])
            self.assertEqual(fake_client.dang_ky_calls, [])
            self.assertEqual(fake_client.confirm_calls, 0)

    def test_permanent_rule_error_skips_option(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            session_file = Path(tmpdir) / "session.local.json"
            session_file.write_text('{"cookie": "JSESSIONID=init"}', encoding="utf-8")

            class _RuleErrorClient(_FakeClient):
                def get_nhom_lop(self, mon_hoc_id: str) -> list[LiveGroupInfo]:
                    return [LiveGroupInfo("9001", "101", "L01", 10, 50, 40, "", "")]

                def dang_ky(self, nlmh_id: str) -> ActionResult:
                    self.dang_ky_calls.append(nlmh_id)
                    return ActionResult(
                        ok=False,
                        code="ERROR",
                        message="Không đủ điều kiện: thiếu môn tiên quyết",
                        raw="{}",
                    )

            fake_client = _RuleErrorClient("init")
            plan = PlanConfig(
                courses=[
                    Course(
                        course_code="CO2003",
                        name="DSA",
                        options=[ClassGroup(group_code="L01", priority=1)],
                    )
                ]
            )
            watcher = CourseWatcher(
                client_factory=lambda _ck: fake_client,  # type: ignore[arg-type]
                plan_config=plan,
                settings=AppSettings(min_interval_sec=0.0, max_interval_sec=0.0),
                notifier=Notifier(),
                session_path=session_file,
                sleep_fn=lambda _s: None,
            )
            completed = watcher.run(max_cycles=3)
            self.assertEqual(completed, [])
            # Permanent error should only trigger 1 dang_ky call across 3 cycles.
            self.assertEqual(fake_client.dang_ky_calls, ["9001"])

    def test_session_expired_hot_reload_and_network_backoff(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            session_file = Path(tmpdir) / "session.local.json"
            session_file.write_text('{"cookie": "JSESSIONID=old"}', encoding="utf-8")
            seen_cookies: list[str] = []

            class _FlakyClient(_FakeClient):
                def __init__(self, cookie: str) -> None:
                    super().__init__(cookie)
                    seen_cookies.append(cookie)
                    self.attempts = 0

                def get_nhom_lop(self, mon_hoc_id: str) -> list[LiveGroupInfo]:
                    self.attempts += 1
                    if self.cookie == "JSESSIONID=old":
                        raise SessionExpiredError("Hết phiên")
                    if self.attempts == 1:
                        raise requests.ConnectionError("502 Bad Gateway")
                    return [LiveGroupInfo("9001", "101", "L01", 10, 50, 40, "", "")]

            sleep_calls: list[float] = []

            def fake_sleep(secs: float) -> None:
                sleep_calls.append(secs)
                # Update session file on first sleep after SessionExpiredError.
                if len(sleep_calls) == 1:
                    session_file.write_text('{"cookie": "JSESSIONID=fresh"}', encoding="utf-8")

            plan = PlanConfig(
                courses=[
                    Course(
                        course_code="CO2003",
                        name="DSA",
                        options=[ClassGroup(group_code="L01", priority=1)],
                    )
                ]
            )
            watcher = CourseWatcher(
                client_factory=lambda ck: _FlakyClient(ck),  # type: ignore[arg-type]
                plan_config=plan,
                settings=AppSettings(min_interval_sec=0.0, max_interval_sec=0.0),
                notifier=Notifier(),
                session_path=session_file,
                sleep_fn=fake_sleep,
            )
            completed = watcher.run(max_cycles=5)
            self.assertEqual(completed, ["CO2003"])
            self.assertEqual(seen_cookies, ["JSESSIONID=old", "JSESSIONID=fresh"])
            self.assertEqual(sleep_calls, [5.0, 5.0])


class TestWebUI(unittest.TestCase):
    def test_web_ui_endpoints(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            plan_file = Path(tmpdir) / "plan.json"
            sample = load_plan(ROOT_DIR / "config" / "plan.json")
            plan_file.write_text(
                json.dumps(sample.to_dict(), ensure_ascii=False),
                encoding="utf-8",
            )

            server = create_server(plan_file, host="127.0.0.1", port=0)
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                base = f"http://127.0.0.1:{port}"
                r_html = requests.get(f"{base}/", timeout=5)
                self.assertEqual(r_html.status_code, 200)
                self.assertIn("MyBK ĐKMH", r_html.text)

                r_plan = requests.get(f"{base}/api/plan", timeout=5)
                self.assertEqual(r_plan.status_code, 200)
                plan_data = r_plan.json()
                self.assertGreaterEqual(len(plan_data["courses"]), 1)

                r_gen = requests.post(
                    f"{base}/api/generate",
                    json={"courses": plan_data["courses"]},
                    timeout=5,
                )
                self.assertEqual(r_gen.status_code, 200)
                gen_data = r_gen.json()
                self.assertTrue(gen_data["ok"])
                self.assertGreaterEqual(len(gen_data["plans"]), 1)

                plan_data["selected_plan_index"] = 1
                r_save = requests.post(f"{base}/api/plan", json=plan_data, timeout=5)
                self.assertEqual(r_save.status_code, 200)
                self.assertTrue(r_save.json()["ok"])
                reloaded = load_plan(plan_file)
                self.assertEqual(reloaded.selected_plan_index, 1)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
