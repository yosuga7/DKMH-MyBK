"""Schedule conflict checking and combination planning."""

from __future__ import annotations

from models import ClassGroup, Course, SchedulePlan, Session


def sessions_conflict(s1: Session, s2: Session) -> bool:
    """Return True when two sessions overlap in day, period, and active weeks."""
    if s1.day != s2.day:
        return False
    period_overlap = not (s1.end_period < s2.start_period or s2.end_period < s1.start_period)
    if not period_overlap:
        return False
    if s1.weeks and s2.weeks:
        return bool(set(s1.weeks) & set(s2.weeks))
    return True


def groups_conflict(g1: ClassGroup, g2: ClassGroup) -> bool:
    """Return True if any session in g1 conflicts with any session in g2."""
    return any(
        sessions_conflict(s1, s2)
        for s1 in g1.sessions
        for s2 in g2.sessions
    )


def generate_valid_schedules(
    courses: list[Course],
    max_results: int = 30,
) -> list[SchedulePlan]:
    """Find non-conflicting course group combinations ranked by priority and compactness."""
    active_courses = [c for c in courses if c.enabled and c.options]
    if not active_courses:
        return []

    sorted_options_per_course = [
        sorted(course.options, key=lambda g: g.priority)
        for course in active_courses
    ]

    valid_plans: list[SchedulePlan] = []
    chosen_groups: list[ClassGroup] = []
    # Cap intermediate collection so large search spaces stay fast while preserving best plans.
    collect_limit = max(max_results * 40, 2000)

    def backtrack(idx: int) -> None:
        if len(valid_plans) >= collect_limit:
            return
        if idx == len(active_courses):
            score = sum(g.priority for g in chosen_groups)
            days_count = len({s.day for g in chosen_groups for s in g.sessions})
            selections = [
                {
                    "course_code": active_courses[i].course_code,
                    "course_name": active_courses[i].name,
                    "mon_hoc_id": active_courses[i].mon_hoc_id,
                    "group_code": chosen_groups[i].group_code,
                    "priority": chosen_groups[i].priority,
                    "nlmh_id": chosen_groups[i].nlmh_id,
                    "note": chosen_groups[i].note,
                    "sessions": [s.to_dict() for s in chosen_groups[i].sessions],
                }
                for i in range(len(active_courses))
            ]
            valid_plans.append(
                SchedulePlan(score=score, days_count=days_count, selections=selections)
            )
            return

        for option in sorted_options_per_course[idx]:
            if any(groups_conflict(option, existing) for existing in chosen_groups):
                continue
            chosen_groups.append(option)
            backtrack(idx + 1)
            chosen_groups.pop()

    backtrack(0)
    valid_plans.sort(key=lambda p: (p.score, p.days_count))
    return valid_plans[:max_results]


def _format_sessions(sessions: list[dict]) -> str:
    if not sessions:
        return "(chưa khai báo tiết)"
    parts = []
    for s in sessions:
        room = f" {s['room']}" if s.get("room") else ""
        kind = f" [{s['kind']}]" if s.get("kind") else ""
        parts.append(f"T{s['day']} t{s['start_period']}-{s['end_period']}{room}{kind}")
    return ", ".join(parts)


def format_plan_table(plan: SchedulePlan) -> str:
    """Format a SchedulePlan into a readable multi-line table for terminal output."""
    lines = [
        f"Điểm ưu tiên: {plan.score} (càng nhỏ càng sát NV1) | Số ngày đến trường: {plan.days_count}",
        "-" * 88,
        f"{'Mã môn':<10} {'Nhóm':<8} {'NV':<4} {'Lịch học':<45} {'Tên môn'}",
        "-" * 88,
    ]
    for item in plan.selections:
        sess_str = _format_sessions(item.get("sessions", []))
        lines.append(
            f"{item['course_code']:<10} {item['group_code']:<8} {item['priority']:<4} "
            f"{sess_str:<45} {item.get('course_name', '')}"
        )
    lines.append("-" * 88)
    return "\n".join(lines)
