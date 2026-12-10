"""Data models and configuration persistence for the MyBK DKMH tool."""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any


@dataclass
class Session:
    """Single weekly class session (theory, exercise, or lab)."""

    day: int
    start_period: int
    end_period: int
    weeks: list[int] = field(default_factory=list)
    room: str = ""
    kind: str = "LT"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Session":
        return cls(
            day=int(data["day"]),
            start_period=int(data["start_period"]),
            end_period=int(data["end_period"]),
            weeks=[int(w) for w in data.get("weeks", [])],
            room=str(data.get("room", "")),
            kind=str(data.get("kind", "LT")),
        )


@dataclass
class ClassGroup:
    """A candidate class group (nhóm lớp) for a course, with priority and sessions."""

    group_code: str
    priority: int = 1
    nlmh_id: str = ""
    extra_nlmh_ids: list[str] = field(default_factory=list)
    sessions: list[Session] = field(default_factory=list)
    note: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "group_code": self.group_code,
            "priority": self.priority,
            "nlmh_id": self.nlmh_id,
            "extra_nlmh_ids": list(self.extra_nlmh_ids),
            "sessions": [s.to_dict() for s in self.sessions],
            "note": self.note,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ClassGroup":
        return cls(
            group_code=str(data["group_code"]).strip(),
            priority=int(data.get("priority", 1)),
            nlmh_id=str(data.get("nlmh_id", "")).strip(),
            extra_nlmh_ids=[str(x).strip() for x in data.get("extra_nlmh_ids", []) if str(x).strip()],
            sessions=[Session.from_dict(s) for s in data.get("sessions", [])],
            note=str(data.get("note", "")),
        )


@dataclass
class Course:
    """A desired course and its ordered fallback class groups."""

    course_code: str
    name: str = ""
    mon_hoc_id: str = ""
    enabled: bool = True
    options: list[ClassGroup] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "course_code": self.course_code,
            "name": self.name,
            "mon_hoc_id": self.mon_hoc_id,
            "enabled": self.enabled,
            "options": [o.to_dict() for o in self.options],
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Course":
        return cls(
            course_code=str(data["course_code"]).strip().upper(),
            name=str(data.get("name", "")).strip(),
            mon_hoc_id=str(data.get("mon_hoc_id", "")).strip(),
            enabled=bool(data.get("enabled", True)),
            options=[ClassGroup.from_dict(o) for o in data.get("options", [])],
        )


@dataclass
class SchedulePlan:
    """A valid, conflict-free schedule combination produced by the planner."""

    score: int
    days_count: int
    selections: list[dict[str, Any]]

    def to_dict(self) -> dict[str, Any]:
        return {
            "score": self.score,
            "days_count": self.days_count,
            "selections": self.selections,
        }


@dataclass
class PlanConfig:
    """Top-level schedule plan configuration persisted to JSON."""

    courses: list[Course] = field(default_factory=list)
    selected_plan_index: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "selected_plan_index": self.selected_plan_index,
            "courses": [c.to_dict() for c in self.courses],
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "PlanConfig":
        idx = data.get("selected_plan_index")
        return cls(
            courses=[Course.from_dict(c) for c in data.get("courses", [])],
            selected_plan_index=int(idx) if idx is not None else None,
        )


@dataclass
class AppSettings:
    """Runtime settings for polling intervals, active dotDK, and notifications."""

    hoc_ky_id: str = ""
    dot_dk_id: str = ""
    dot_dk_hoc_vien_id: str = ""
    min_interval_sec: float = 4.0
    max_interval_sec: float = 8.0
    auto_confirm: bool = True
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    request_timeout_sec: float = 15.0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "AppSettings":
        min_iv = float(data.get("min_interval_sec", 4.0))
        max_iv = float(data.get("max_interval_sec", 8.0))
        if max_iv < min_iv:
            max_iv = min_iv
        return cls(
            hoc_ky_id=str(data.get("hoc_ky_id", "")).strip(),
            dot_dk_id=str(data.get("dot_dk_id", "")).strip(),
            dot_dk_hoc_vien_id=str(data.get("dot_dk_hoc_vien_id", "")).strip(),
            min_interval_sec=min_iv,
            max_interval_sec=max_iv,
            auto_confirm=bool(data.get("auto_confirm", True)),
            telegram_bot_token=str(data.get("telegram_bot_token", "")).strip(),
            telegram_chat_id=str(data.get("telegram_chat_id", "")).strip(),
            request_timeout_sec=float(data.get("request_timeout_sec", 15.0)),
        )


def load_plan(path: str | Path) -> PlanConfig:
    file_path = Path(path)
    if not file_path.exists():
        return PlanConfig()
    with file_path.open("r", encoding="utf-8") as fh:
        return PlanConfig.from_dict(json.load(fh))


def save_plan(path: str | Path, plan: PlanConfig) -> None:
    file_path = Path(path)
    file_path.parent.mkdir(parents=True, exist_ok=True)
    with file_path.open("w", encoding="utf-8") as fh:
        json.dump(plan.to_dict(), fh, ensure_ascii=False, indent=2)


def load_settings(path: str | Path) -> AppSettings:
    file_path = Path(path)
    if not file_path.exists():
        return AppSettings()
    with file_path.open("r", encoding="utf-8") as fh:
        return AppSettings.from_dict(json.load(fh))


def load_cookie(session_path: str | Path) -> str:
    """Read MyBK cookie from MYBK_COOKIE env var first, then session.local.json."""
    env_cookie = os.environ.get("MYBK_COOKIE", "").strip()
    if env_cookie:
        return env_cookie
    file_path = Path(session_path)
    if not file_path.exists():
        return ""
    try:
        with file_path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        return str(data.get("cookie", "")).strip()
    except (OSError, json.JSONDecodeError):
        return ""
