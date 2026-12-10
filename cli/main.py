"""CLI entry point for MyBK DKMH schedule planner and auto-registration watcher."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from models import load_cookie, load_plan, load_settings
from mybk_client import MyBKClient, MyBKError
from notifier import Notifier
from planner import format_plan_table, generate_valid_schedules
from watcher import CourseWatcher
from web_ui import serve_ui

ROOT_DIR = Path(__file__).resolve().parent
DEFAULT_PLAN = ROOT_DIR / "config" / "plan.json"
DEFAULT_SETTINGS = ROOT_DIR / "config" / "settings.json"
LOCAL_SETTINGS = ROOT_DIR / "config" / "settings.local.json"
DEFAULT_SESSION = ROOT_DIR / "config" / "session.local.json"


def _resolve_settings_path(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit)
    if LOCAL_SETTINGS.exists():
        return LOCAL_SETTINGS
    return DEFAULT_SETTINGS


def _build_client(session_path: Path, timeout: float, debug_dir: Path | None = None) -> MyBKClient:
    cookie = load_cookie(session_path)
    if not cookie:
        print(
            f"Lỗi: Chưa có cookie. Hãy tạo {session_path} với nội dung "
            '{"cookie": "..."} hoặc đặt biến môi trường MYBK_COOKIE.',
            file=sys.stderr,
        )
        sys.exit(2)
    return MyBKClient(cookie=cookie, timeout=timeout, debug_dir=debug_dir)


def cmd_ui(args: argparse.Namespace) -> int:
    serve_ui(Path(args.plan), host=args.host, port=args.port)
    return 0


def cmd_plan(args: argparse.Namespace) -> int:
    plan_cfg = load_plan(args.plan)
    plans = generate_valid_schedules(plan_cfg.courses, max_results=args.top)
    if not plans:
        print("Không tìm thấy phương án nào không trùng lịch (hoặc chưa bật môn nào).")
        return 1
    print(f"Tìm thấy {len(plans)} phương án tối ưu nhất:\n")
    for idx, p in enumerate(plans, 1):
        print(f"=== Phương án #{idx} ===")
        print(format_plan_table(p))
        print()
    return 0


def cmd_dots(args: argparse.Namespace) -> int:
    settings = load_settings(_resolve_settings_path(args.settings))
    client = _build_client(Path(args.session), settings.request_timeout_sec)
    try:
        dots = client.get_danh_sach_dot_dk(args.hoc_ky)
    except MyBKError as exc:
        print(f"Lỗi MyBK: {exc}", file=sys.stderr)
        return 1
    if not dots:
        print("Không parse được đợt ĐK nào từ phản hồi.")
        return 0
    for d in dots:
        status = "BỊ KHÓA" if d.khong_dang_ky_yn else "MỞ"
        print(
            f"[{status}] dotDKId={d.dot_dk_id} | dotDKHocVienId={d.dot_dk_hoc_vien_id} | "
            f"{d.raw_text} {('(' + d.ly_do + ')') if d.ly_do else ''}"
        )
    return 0


def cmd_inspect(args: argparse.Namespace) -> int:
    settings = load_settings(_resolve_settings_path(args.settings))
    debug_dir = ROOT_DIR / "debug_html" if args.save_html else None
    client = _build_client(Path(args.session), settings.request_timeout_sec, debug_dir=debug_dir)

    try:
        if settings.dot_dk_id and settings.dot_dk_hoc_vien_id:
            client.select_dot_dk(settings.dot_dk_id, settings.dot_dk_hoc_vien_id)
        courses = client.search_mon_hoc(args.msmh)
    except MyBKError as exc:
        print(f"Lỗi MyBK: {exc}", file=sys.stderr)
        return 1

    if not courses:
        print(f"Không tìm thấy môn {args.msmh}.")
        return 1

    for c in courses:
        print(f"\nMôn: {c.course_code or args.msmh} | monHocId={c.mon_hoc_id} | {c.name}")
        groups = client.get_nhom_lop(c.mon_hoc_id)
        if not groups:
            print("  (Không parse được nhóm lớp; thử chạy kèm --save-html để kiểm tra HTML)")
            continue
        for g in groups:
            slot_str = (
                f"{g.enrolled}/{g.capacity} (còn {g.remaining})"
                if g.capacity is not None
                else "không rõ sĩ số"
            )
            kem_str = f" | groupkem={g.groupkem}" if g.groupkem else ""
            print(
                f"  - Nhóm {g.group_code or '?':<6} | NLMHId={g.nlmh_id or '(full/ẩn)':<10} | "
                f"Sĩ số: {slot_str}{kem_str}"
            )
    return 0


def cmd_watch(args: argparse.Namespace) -> int:
    settings = load_settings(_resolve_settings_path(args.settings))
    plan_cfg = load_plan(args.plan)
    notifier = Notifier(settings.telegram_bot_token, settings.telegram_chat_id)
    watcher = CourseWatcher(
        client_factory=lambda ck: MyBKClient(
            cookie=ck,
            timeout=settings.request_timeout_sec,
        ),
        plan_config=plan_cfg,
        settings=settings,
        notifier=notifier,
        session_path=Path(args.session),
        dry_run=args.dry_run,
    )
    try:
        watcher.run(max_cycles=args.max_cycles)
    except KeyboardInterrupt:
        notifier.send("Đã dừng treo máy theo yêu cầu người dùng.")
    except MyBKError as exc:
        notifier.send(f"Dừng watcher: {exc}", level="ERROR")
        return 1
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mybk-dkmh",
        description="Công cụ soạn lịch sẵn & treo máy auto đăng ký môn học MyBK (HCMUT).",
    )
    parser.add_argument("--plan", default=str(DEFAULT_PLAN), help="Đường dẫn file plan.json")
    parser.add_argument("--settings", default=None, help="Đường dẫn file settings.json")
    parser.add_argument("--session", default=str(DEFAULT_SESSION), help="Đường dẫn file session.local.json")

    sub = parser.add_subparsers(dest="command", required=True)

    p_ui = sub.add_parser("ui", help="Mở giao diện web localhost để soạn lịch trực quan")
    p_ui.add_argument("--host", default="127.0.0.1")
    p_ui.add_argument("--port", type=int, default=8765)
    p_ui.set_defaults(func=cmd_ui)

    p_plan = sub.add_parser("plan", help="Kiểm tra trùng lịch & gợi ý top phương án trên CLI")
    p_plan.add_argument("--top", type=int, default=5)
    p_plan.set_defaults(func=cmd_plan)

    p_dots = sub.add_parser("dots", help="Lấy danh sách đợt đăng ký (dotDKId, dotDKHocVienId)")
    p_dots.add_argument("--hoc-ky", required=True, help="Mã hocKyId trên trang ĐKMH")
    p_dots.set_defaults(func=cmd_dots)

    p_inspect = sub.add_parser("inspect", help="Tra cứu monHocId, NLMHId và sĩ số thực tế của 1 môn")
    p_inspect.add_argument("--msmh", required=True, help="Mã số môn học (VD: CO2003)")
    p_inspect.add_argument("--save-html", action="store_true", help="Lưu HTML thô vào debug_html/")
    p_inspect.set_defaults(func=cmd_inspect)

    p_watch = sub.add_parser("watch", help="Treo máy canh slot & tự động đăng ký")
    p_watch.add_argument("--dry-run", action="store_true", help="Chạy thử, chỉ in log mà không gọi dangKy.action")
    p_watch.add_argument("--max-cycles", type=int, default=None, help="Giới hạn số vòng lặp (hữu ích khi test)")
    p_watch.set_defaults(func=cmd_watch)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
