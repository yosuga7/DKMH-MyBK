"""Auto-registration watcher loop with conflict guard, backoff, and cookie reload."""

from __future__ import annotations

import random
import time
from pathlib import Path
from typing import Callable

import requests

from models import AppSettings, ClassGroup, Course, PlanConfig, load_cookie
from mybk_client import LiveGroupInfo, MyBKClient, MyBKError, SessionExpiredError
from notifier import Notifier
from planner import groups_conflict

PERMANENT_ERROR_KEYWORDS = (
    "tiên quyết",
    "vượt quá",
    "đã đăng ký",
    "không đủ điều kiện",
    "trùng lịch",
    "không được phép",
    "học trước",
)


def _is_permanent_error(message: str) -> bool:
    lower = message.lower()
    return any(kw in lower for kw in PERMANENT_ERROR_KEYWORDS)


def _match_live_group(
    option: ClassGroup,
    live_groups: list[LiveGroupInfo],
) -> LiveGroupInfo | None:
    if option.nlmh_id:
        for lg in live_groups:
            if lg.nlmh_id and lg.nlmh_id == option.nlmh_id:
                return lg
    target_code = option.group_code.strip().upper()
    if target_code:
        for lg in live_groups:
            if lg.group_code.strip().upper() == target_code:
                return lg
    return None


class CourseWatcher:
    """Polls MyBK DKMH slots and registers non-conflicting class groups by priority."""

    def __init__(
        self,
        client_factory: Callable[[str], MyBKClient],
        plan_config: PlanConfig,
        settings: AppSettings,
        notifier: Notifier,
        session_path: str | Path,
        dry_run: bool = False,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> None:
        self.client_factory = client_factory
        self.plan_config = plan_config
        self.settings = settings
        self.notifier = notifier
        self.session_path = Path(session_path)
        self.dry_run = dry_run
        self.sleep_fn = sleep_fn

        self.pending_courses: list[Course] = [
            c for c in plan_config.courses if c.enabled and c.options
        ]
        self.registered_groups: list[ClassGroup] = []
        self.skipped_options: set[tuple[str, str]] = set()
        self.completed_courses: list[str] = []

    def _initialize_session(self, client: MyBKClient) -> None:
        if self.settings.dot_dk_id and self.settings.dot_dk_hoc_vien_id:
            res = client.select_dot_dk(
                self.settings.dot_dk_id,
                self.settings.dot_dk_hoc_vien_id,
            )
            if res.ok:
                self.notifier.send(
                    f"Đã kích hoạt đợt ĐK {self.settings.dot_dk_id}: {res.message}"
                )
            else:
                self.notifier.send(
                    f"Không thể chọn đợt ĐK {self.settings.dot_dk_id}: {res.message}",
                    level="WARN",
                )

        existing = client.get_ket_qua_dang_ky()
        existing_codes = {item.course_code.upper(): item for item in existing}
        if not existing_codes:
            return

        still_pending: list[Course] = []
        for course in self.pending_courses:
            code_u = course.course_code.upper()
            if code_u in existing_codes:
                reg_item = existing_codes[code_u]
                self.completed_courses.append(code_u)
                # Record matching option's schedule so remaining courses still check conflicts.
                raw_upper = reg_item.raw_text.upper()
                matched_opt = next(
                    (
                        opt
                        for opt in course.options
                        if opt.group_code and opt.group_code.upper() in raw_upper
                    ),
                    None,
                )
                if matched_opt:
                    self.registered_groups.append(matched_opt)
                self.notifier.send(
                    f"Môn {code_u} đã có trong kết quả đăng ký (ketquaId={reg_item.ketqua_id}), bỏ qua."
                )
            else:
                still_pending.append(course)
        self.pending_courses = still_pending

    def _resolve_mon_hoc_id(self, client: MyBKClient, course: Course) -> str:
        if course.mon_hoc_id:
            return course.mon_hoc_id
        results = client.search_mon_hoc(course.course_code)
        if not results:
            return ""
        target = course.course_code.upper()
        for r in results:
            if r.course_code.upper() == target:
                course.mon_hoc_id = r.mon_hoc_id
                return r.mon_hoc_id
        if len(results) == 1:
            course.mon_hoc_id = results[0].mon_hoc_id
            return results[0].mon_hoc_id
        return ""

    def _wait_for_updated_cookie(self, previous_cookie: str) -> str:
        prev_mtime = (
            self.session_path.stat().st_mtime if self.session_path.exists() else None
        )
        while True:
            self.sleep_fn(5.0)
            current_cookie = load_cookie(self.session_path)
            current_mtime = (
                self.session_path.stat().st_mtime if self.session_path.exists() else None
            )
            if current_cookie and (
                current_cookie != previous_cookie or current_mtime != prev_mtime
            ):
                self.notifier.send("Đã phát hiện cookie mới, khôi phục canh slot...")
                return current_cookie

    def _process_course(self, client: MyBKClient, course: Course) -> bool:
        """Check and try registering a single course. Returns True when course is done."""
        mon_hoc_id = self._resolve_mon_hoc_id(client, course)
        live_groups: list[LiveGroupInfo] | None = None
        if mon_hoc_id:
            live_groups = client.get_nhom_lop(mon_hoc_id)
        else:
            has_direct_id = any(bool(opt.nlmh_id) for opt in course.options)
            if not has_direct_id:
                self.notifier.send(
                    f"Chưa tìm thấy môn {course.course_code} trong đợt ĐK hiện tại.",
                    level="WARN",
                )
                return False

        for opt in sorted(course.options, key=lambda o: o.priority):
            skip_key = (course.course_code.upper(), opt.group_code.upper())
            if skip_key in self.skipped_options:
                continue

            if any(groups_conflict(opt, reg) for reg in self.registered_groups):
                continue

            target_nlmh_id = ""
            if live_groups is not None:
                live = _match_live_group(opt, live_groups)
                if live is None:
                    continue
                if live.remaining is not None and live.remaining <= 0:
                    continue
                target_nlmh_id = opt.nlmh_id or live.nlmh_id
            else:
                target_nlmh_id = opt.nlmh_id

            if not target_nlmh_id:
                continue

            if self.dry_run:
                self.notifier.send(
                    f"[DRY-RUN] Sẽ đăng ký {course.course_code} - {opt.group_code} (NLMHId={target_nlmh_id})."
                )
                self.registered_groups.append(opt)
                self.completed_courses.append(course.course_code.upper())
                return True

            res = client.dang_ky(target_nlmh_id)
            if res.ok:
                for extra_id in opt.extra_nlmh_ids:
                    extra_res = client.dang_ky(extra_id)
                    if not extra_res.ok:
                        self.notifier.send(
                            f"Cảnh báo nhóm kèm {extra_id} ({course.course_code}): {extra_res.message}",
                            level="WARN",
                        )

                self.registered_groups.append(opt)
                self.completed_courses.append(course.course_code.upper())
                confirm_note = ""
                if self.settings.auto_confirm:
                    confirm_res = client.xac_nhan_ket_qua()
                    confirm_note = (
                        f" | Xác nhận: {confirm_res.message}"
                        if confirm_res.ok
                        else f" | Cảnh báo xác nhận: {confirm_res.message}"
                    )
                self.notifier.send(
                    f"Đăng ký thành công {course.course_code} ({opt.group_code}) - {res.message}{confirm_note}",
                    level="SUCCESS",
                )
                return True

            if _is_permanent_error(res.message):
                self.skipped_options.add(skip_key)
                self.notifier.send(
                    f"Bỏ qua {course.course_code} ({opt.group_code}) do lỗi quy chế: {res.message}",
                    level="WARN",
                )
            else:
                self.notifier.send(
                    f"Thử {course.course_code} ({opt.group_code}) chưa thành công: {res.message}",
                    level="INFO",
                )

        return False

    def run(self, max_cycles: int | None = None) -> list[str]:
        """Run polling loop until all enabled courses register or max_cycles completes."""
        if not self.pending_courses:
            self.notifier.send("Không có môn nào đang bật trong kế hoạch.", level="WARN")
            return []

        cookie = load_cookie(self.session_path)
        if not cookie:
            raise SessionExpiredError(
                f"Chưa tìm thấy cookie trong {self.session_path} hoặc biến môi trường MYBK_COOKIE."
            )

        client = self.client_factory(cookie)
        initialized = False
        backoff = 5.0
        cycle = 0

        while self.pending_courses:
            if max_cycles is not None and cycle >= max_cycles:
                break
            cycle += 1

            try:
                if not initialized:
                    self._initialize_session(client)
                    initialized = True
                    if not self.pending_courses:
                        break

                for course in list(self.pending_courses):
                    done = self._process_course(client, course)
                    if done:
                        self.pending_courses.remove(course)

                backoff = 5.0

                if not self.pending_courses:
                    self.notifier.send(
                        f"Hoàn tất! Đã xử lý xong: {', '.join(self.completed_courses)}.",
                        level="SUCCESS",
                    )
                    break

                if max_cycles is not None and cycle >= max_cycles:
                    break

                delay = random.uniform(
                    self.settings.min_interval_sec,
                    self.settings.max_interval_sec,
                )
                self.sleep_fn(delay)

            except SessionExpiredError as exc:
                self.notifier.send(
                    f"{exc} Vui lòng dán cookie mới vào {self.session_path}.",
                    level="ALERT",
                )
                cookie = self._wait_for_updated_cookie(cookie)
                client = self.client_factory(cookie)
                initialized = False
                backoff = 5.0

            except (requests.RequestException, MyBKError) as exc:
                self.notifier.send(
                    f"Lỗi tạm thời ({exc}). Chờ {backoff:.0f}s trước khi thử lại...",
                    level="WARN",
                )
                if max_cycles is not None and cycle >= max_cycles:
                    break
                self.sleep_fn(backoff)
                backoff = min(30.0, backoff * 2.0)

        return list(self.completed_courses)
