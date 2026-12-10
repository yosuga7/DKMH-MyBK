/**
 * Schedule conflict checking and backtracking combination planner.
 * Pure ES module with zero browser dependencies.
 */

export function sessionsConflict(s1, s2) {
  if (Number(s1.day) !== Number(s2.day)) return false;
  const start1 = Number(s1.start_period);
  const end1 = Number(s1.end_period);
  const start2 = Number(s2.start_period);
  const end2 = Number(s2.end_period);
  const periodOverlap = !(end1 < start2 || end2 < start1);
  if (!periodOverlap) return false;

  const w1 = Array.isArray(s1.weeks) ? s1.weeks : [];
  const w2 = Array.isArray(s2.weeks) ? s2.weeks : [];
  if (w1.length > 0 && w2.length > 0) {
    const set2 = new Set(w2.map(Number));
    return w1.some((w) => set2.has(Number(w)));
  }
  return true;
}

export function groupsConflict(g1, g2) {
  const sess1 = g1?.sessions || [];
  const sess2 = g2?.sessions || [];
  for (const s1 of sess1) {
    for (const s2 of sess2) {
      if (sessionsConflict(s1, s2)) return true;
    }
  }
  return false;
}

function groupPassesFilters(group, { avoidPeriod1 = false, avoidSaturday = false }) {
  for (const s of group.sessions || []) {
    if (avoidPeriod1 && Number(s.start_period) <= 1) return false;
    if (avoidSaturday && Number(s.day) === 7) return false;
  }
  return true;
}

export function generateValidSchedules(courses, options = {}) {
  const {
    avoidPeriod1 = false,
    avoidSaturday = false,
    preferFewestDays = false,
    maxResults = 30,
  } = options;

  const activeCourses = (courses || []).filter(
    (c) => c && c.enabled !== false && Array.isArray(c.options) && c.options.length > 0
  );
  if (activeCourses.length === 0) return [];

  const filteredOptionsPerCourse = activeCourses.map((course) =>
    course.options
      .filter((g) => groupPassesFilters(g, { avoidPeriod1, avoidSaturday }))
      .slice()
      .sort((a, b) => Number(a.priority || 1) - Number(b.priority || 1))
  );

  if (filteredOptionsPerCourse.some((opts) => opts.length === 0)) {
    return [];
  }

  const validPlans = [];
  const chosenGroups = [];
  const collectLimit = Math.max(maxResults * 40, 2000);

  function backtrack(idx) {
    if (validPlans.length >= collectLimit) return;
    if (idx === activeCourses.length) {
      const score = chosenGroups.reduce((acc, g) => acc + Number(g.priority || 1), 0);
      const daySet = new Set();
      for (const g of chosenGroups) {
        for (const s of g.sessions || []) {
          daySet.add(Number(s.day));
        }
      }
      const selections = activeCourses.map((course, i) => ({
        course_code: course.course_code,
        course_name: course.name || "",
        credits: course.credits ?? null,
        tuition_credits: course.tuition_credits ?? course.credits ?? null,
        calendar_color_id: course.calendar_color_id || "",
        mon_hoc_id: course.mon_hoc_id || "",
        group_code: chosenGroups[i].group_code,
        priority: Number(chosenGroups[i].priority || 1),
        nlmh_id: chosenGroups[i].nlmh_id || "",
        note: chosenGroups[i].note || "",
        sessions: (chosenGroups[i].sessions || []).map((s) => ({ ...s })),
      }));
      validPlans.push({
        score,
        days_count: daySet.size,
        selections,
      });
      return;
    }

    for (const opt of filteredOptionsPerCourse[idx]) {
      if (chosenGroups.some((existing) => groupsConflict(opt, existing))) {
        continue;
      }
      chosenGroups.push(opt);
      backtrack(idx + 1);
      chosenGroups.pop();
    }
  }

  backtrack(0);

  validPlans.sort((a, b) => {
    if (preferFewestDays && a.days_count !== b.days_count) {
      return a.days_count - b.days_count;
    }
    if (a.score !== b.score) return a.score - b.score;
    return a.days_count - b.days_count;
  });

  return validPlans.slice(0, maxResults);
}

export function parseWeeksString(str) {
  const out = [];
  for (const rawPart of String(str || "").split(",")) {
    const part = rawPart.trim();
    if (!part) continue;
    if (part.includes("-")) {
      const [aRaw, bRaw] = part.split("-");
      const a = Number.parseInt(aRaw.trim(), 10);
      const b = Number.parseInt(bRaw.trim(), 10);
      if (Number.isInteger(a) && Number.isInteger(b) && a <= b) {
        for (let w = a; w <= b; w += 1) out.push(w);
      }
    } else {
      const w = Number.parseInt(part, 10);
      if (Number.isInteger(w)) out.push(w);
    }
  }
  return out;
}

export function formatWeeks(weeks) {
  if (!Array.isArray(weeks) || weeks.length === 0) return "";
  const sorted = [...new Set(weeks.map(Number).filter(Number.isInteger))].sort(
    (a, b) => a - b
  );
  if (sorted.length === 0) return "";
  const ranges = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? `${start}` : `${start}-${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? `${start}` : `${start}-${end}`);
  return ranges.join(",");
}

export function createDefaultSamplePlan() {
  const allWeeks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  const evenWeeks = [2, 4, 6, 8, 10, 12, 14];
  const oddWeeks = [1, 3, 5, 7, 9, 11, 13, 15];
  return {
    selected_plan_index: 0,
    courses: [
      {
        course_code: "CO2003",
        name: "Cấu trúc dữ liệu và giải thuật",
        credits: 4,
        tuition_credits: 4,
        calendar_color_id: "7",
        mon_hoc_id: "",
        enabled: true,
        options: [
          {
            group_code: "L01",
            priority: 1,
            nlmh_id: "",
            extra_nlmh_ids: [],
            note: "Mẫu: Sáng T2 + BT tuần chẵn T5",
            sessions: [
              { day: 2, start_period: 2, end_period: 4, weeks: allWeeks, room: "H6-201", kind: "LT" },
              { day: 5, start_period: 7, end_period: 8, weeks: evenWeeks, room: "H6-302", kind: "BT" },
            ],
          },
          {
            group_code: "L02",
            priority: 2,
            nlmh_id: "",
            extra_nlmh_ids: [],
            note: "Dự phòng Chiều T3",
            sessions: [
              { day: 3, start_period: 7, end_period: 9, weeks: allWeeks, room: "H1-101", kind: "LT" },
              { day: 6, start_period: 2, end_period: 3, weeks: evenWeeks, room: "H1-102", kind: "BT" },
            ],
          },
        ],
      },
      {
        course_code: "CO2011",
        name: "Mô hình hóa toán học",
        credits: 3,
        tuition_credits: 3,
        calendar_color_id: "2",
        mon_hoc_id: "",
        enabled: true,
        options: [
          {
            group_code: "L01",
            priority: 1,
            nlmh_id: "",
            extra_nlmh_ids: [],
            note: "Trùng với CO2003 L02",
            sessions: [
              { day: 3, start_period: 7, end_period: 9, weeks: allWeeks, room: "H2-204", kind: "LT" },
            ],
          },
          {
            group_code: "L03",
            priority: 2,
            nlmh_id: "",
            extra_nlmh_ids: [],
            note: "Dự phòng Sáng T4",
            sessions: [
              { day: 4, start_period: 2, end_period: 4, weeks: allWeeks, room: "H2-205", kind: "LT" },
            ],
          },
        ],
      },
      {
        course_code: "MT2013",
        name: "Xác suất và Thống kê",
        credits: 4,
        tuition_credits: 4,
        calendar_color_id: "5",
        mon_hoc_id: "",
        enabled: true,
        options: [
          {
            group_code: "L04",
            priority: 1,
            nlmh_id: "",
            extra_nlmh_ids: [],
            note: "Chiều T6 + BT tuần lẻ T5",
            sessions: [
              { day: 6, start_period: 7, end_period: 9, weeks: allWeeks, room: "B4-301", kind: "LT" },
              { day: 5, start_period: 7, end_period: 8, weeks: oddWeeks, room: "B4-302", kind: "BT" },
            ],
          },
          {
            group_code: "L05",
            priority: 2,
            nlmh_id: "",
            extra_nlmh_ids: [],
            note: "Dự phòng Chiều T4",
            sessions: [
              { day: 4, start_period: 7, end_period: 9, weeks: allWeeks, room: "B4-305", kind: "LT" },
            ],
          },
        ],
      },
    ],
  };
}
