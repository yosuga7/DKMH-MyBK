import { MYBK_DKMH_URL, ext } from "./lib/browser-api.js";
import {
  DEFAULT_GOOGLE_CLIENT_ID,
  GOOGLE_CALENDAR_COLORS,
  assignDistinctCourseColors,
  buildCalendarEvents,
  buildGoogleOAuthUrl,
  cleanupPrimaryMyBKEvents,
  extractAuthFromRedirect,
  fetchGoogleUserInfo,
  generateIcsContent,
  getCourseColorInfo,
  snapToMonday,
  suggestCalendarName,
  syncEventsToGoogleCalendar,
} from "./lib/google-calendar.js";
import { MyBKApiClient, SessionExpiredError } from "./lib/mybk-api.js";
import {
  createDefaultSamplePlan,
  formatWeeks,
  generateValidSchedules,
  parseWeeksString,
  sessionsConflict,
} from "./lib/planner.js";
import { CourseWatcher } from "./lib/watcher.js";

const COLORS = [
  "#38bdf8",
  "#4ade80",
  "#fbbf24",
  "#c084fc",
  "#fb7185",
  "#2dd4bf",
  "#a3e635",
  "#f472b6",
];

const SPEED_PRESETS = {
  safe: { minIntervalSec: 4, maxIntervalSec: 8 },
  fast: { minIntervalSec: 3, maxIntervalSec: 5 },
  slow: { minIntervalSec: 10, maxIntervalSec: 15 },
};

const api = new MyBKApiClient();

let planConfig = createDefaultSamplePlan();
let watchSettings = {
  hocKyId: "",
  dotDKId: "",
  dotDKHocVienId: "",
  dotLabel: "",
  speedPreset: "safe",
  autoConfirm: true,
  soundNotify: true,
  dryRun: false,
  autoDropUnlisted: false,
  telegramBotToken: "",
  telegramChatId: "",
  gcalWeek1Date: "",
  gcalCalendarName: "",
  gcalClientId: "",
};
let generatedPlans = [];
let activeWatcher = null;
let keepalivePort = null;
let activatedDotId = "";
let googleAuth = {
  accessToken: "",
  expiresAt: 0,
  email: "",
  name: "",
};

// DOM references
const sessionBadge = document.getElementById("sessionBadge");
const permBanner = document.getElementById("permBanner");
const hocKySelect = document.getElementById("hocKySelect");
const dotDkSelect = document.getElementById("dotDkSelect");
const activeDotInfo = document.getElementById("activeDotInfo");
const searchCourseCode = document.getElementById("searchCourseCode");
const searchStatus = document.getElementById("searchStatus");
const searchResultsBox = document.getElementById("searchResultsBox");
const coursesContainer = document.getElementById("coursesContainer");
const optAvoidP1 = document.getElementById("optAvoidP1");
const optAvoidSat = document.getElementById("optAvoidSat");
const optFewestDays = document.getElementById("optFewestDays");
const planSelect = document.getElementById("planSelect");
const planMeta = document.getElementById("planMeta");
const timetableWrap = document.getElementById("timetableWrap");

const speedPreset = document.getElementById("speedPreset");
const chkAutoConfirm = document.getElementById("chkAutoConfirm");
const chkSoundNotify = document.getElementById("chkSoundNotify");
const chkDryRun = document.getElementById("chkDryRun");
const chkAutoDropUnlisted = document.getElementById("chkAutoDropUnlisted");
const tgBotToken = document.getElementById("tgBotToken");
const tgChatId = document.getElementById("tgChatId");
const watchStateBadge = document.getElementById("watchStateBadge");
const btnStartWatch = document.getElementById("btnStartWatch");
const btnStopWatch = document.getElementById("btnStopWatch");
const watchStatusBody = document.getElementById("watchStatusBody");
const watchLog = document.getElementById("watchLog");
const gcalModal = document.getElementById("gcalModal");
const gcalAccountText = document.getElementById("gcalAccountText");
const btnGoogleSignIn = document.getElementById("btnGoogleSignIn");
const btnGoogleSignOut = document.getElementById("btnGoogleSignOut");
const gcalWeek1Date = document.getElementById("gcalWeek1Date");
const gcalCalendarName = document.getElementById("gcalCalendarName");
const chkGcalReplaceCalendar = document.getElementById("chkGcalReplaceCalendar");
const gcalColorList = document.getElementById("gcalColorList");
const gcalPreviewSummary = document.getElementById("gcalPreviewSummary");
const gcalOauthSetup = document.getElementById("gcalOauthSetup");
const gcalClientId = document.getElementById("gcalClientId");
const gcalRedirectUri = document.getElementById("gcalRedirectUri");
const gcalStatus = document.getElementById("gcalStatus");

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function appendLog(type, message) {
  const ts = new Date().toLocaleTimeString("vi-VN", { hour12: false });
  const line = document.createElement("div");
  line.className = `log-line ${type}`;
  line.textContent = `[${ts}] [${type}] ${message}`;
  watchLog.appendChild(line);
  watchLog.scrollTop = watchLog.scrollHeight;
}

async function saveAllState() {
  await ext.storageSet({ planConfig, watchSettings, googleAuth });
}

async function refreshSessionStatus() {
  const hasPerm = await ext.hasHostPermission();
  if (!hasPerm) {
    permBanner.classList.remove("hidden");
    sessionBadge.className = "badge err";
    sessionBadge.textContent = "Chưa cấp quyền MyBK";
    return false;
  }
  permBanner.classList.add("hidden");

  sessionBadge.className = "badge checking";
  sessionBadge.textContent = "Đang kiểm tra...";
  try {
    await api.checkSession();
    sessionBadge.className = "badge ok";
    sessionBadge.textContent = "🟢 Đã đăng nhập MyBK";
    return true;
  } catch {
    sessionBadge.className = "badge err";
    sessionBadge.textContent = "🔴 Chưa đăng nhập MyBK";
    return false;
  }
}

async function ensureDotActivated(dotDKId, dotDKHocVienId) {
  if (!dotDKId || !dotDKHocVienId) return;
  if (activatedDotId === dotDKId) return;
  await api.selectDotDK(dotDKId, dotDKHocVienId);
  await api.getDanhSachMonHocDangKy(dotDKId);
  activatedDotId = dotDKId;
}

async function loadSemestersAndPeriods() {
  try {
    const { semesters, activeDotId } = await api.fetchFormPage();
    hocKySelect.innerHTML = "";
    if (semesters.length === 0) {
      hocKySelect.innerHTML = '<option value="">Không thấy danh sách học kỳ</option>';
      return false;
    }
    for (const s of semesters) {
      const opt = document.createElement("option");
      opt.value = s.hocKyId;
      opt.textContent = s.label;
      if (watchSettings.hocKyId ? s.hocKyId === watchSettings.hocKyId : s.selected) {
        opt.selected = true;
      }
      hocKySelect.appendChild(opt);
    }
    const chosenHk = hocKySelect.value || semesters[0].hocKyId;
    watchSettings.hocKyId = chosenHk;
    await api.ketQuaDangKyView(chosenHk);
    await loadDotDkForSemester(chosenHk, activeDotId);
    await saveAllState();
    return true;
  } catch (err) {
    if (err instanceof SessionExpiredError) {
      await refreshSessionStatus();
    }
    alert(`Không tải được Học kỳ từ MyBK: ${err.message}`);
    return false;
  }
}

async function loadDotDkForSemester(hocKyId, preferredDotId = "") {
  if (!hocKyId) return;
  dotDkSelect.innerHTML = '<option value="">Đang tải đợt ĐK...</option>';
  const dots = await api.getDanhSachDotDK(hocKyId);
  dotDkSelect.innerHTML = '<option value="">-- Chọn đợt đăng ký --</option>';

  if (dots.length === 0) {
    watchSettings.dotDKId = "";
    watchSettings.dotDKHocVienId = "";
    watchSettings.dotLabel = "";
    activatedDotId = "";
    activeDotInfo.textContent = "Đợt này chỉ xem kết quả (không có Đợt ĐK mở)";
    return;
  }

  let selectedDot =
    dots.find((d) => watchSettings.dotDKId && d.dotDKId === watchSettings.dotDKId) ||
    dots.find((d) => preferredDotId && d.dotDKId === preferredDotId) ||
    dots.find((d) => !d.khongDangKyYN) ||
    dots[0];

  for (const d of dots) {
    const opt = document.createElement("option");
    opt.value = JSON.stringify({
      dotDKId: d.dotDKId,
      dotDKHocVienId: d.dotDKHocVienId,
      label: d.label,
    });
    const lockTag = d.khongDangKyYN ? ` [Khóa: ${d.lyDo || "Chưa tới lịch"}]` : "";
    opt.textContent = `${d.label || "Đợt " + d.dotDKId}${lockTag}`;
    if (selectedDot && d.dotDKId === selectedDot.dotDKId) {
      opt.selected = true;
    }
    dotDkSelect.appendChild(opt);
  }

  if (selectedDot) {
    watchSettings.dotDKId = selectedDot.dotDKId;
    watchSettings.dotDKHocVienId = selectedDot.dotDKHocVienId;
    watchSettings.dotLabel = selectedDot.label;
    updateActiveDotLabel();
    try {
      await ensureDotActivated(selectedDot.dotDKId, selectedDot.dotDKHocVienId);
    } catch {
      // Allow inspection even if selecting locked dot throws
    }
  }
}

function isUntouchedSamplePlan() {
  if (!Array.isArray(planConfig.courses) || planConfig.courses.length !== 3) {
    return false;
  }
  return planConfig.courses[0]?.options?.[0]?.note?.startsWith("Mẫu:") || false;
}

async function loadRegisteredCoursesIntoPlanner() {
  try {
    if (!hocKySelect.value) {
      const ok = await loadSemestersAndPeriods();
      if (!ok) return;
    }
    const hocKyId = hocKySelect.value || watchSettings.hocKyId;
    let regs = [];
    if (watchSettings.dotDKId && watchSettings.dotDKHocVienId) {
      try {
        await ensureDotActivated(watchSettings.dotDKId, watchSettings.dotDKHocVienId);
        regs = await api.getKetQuaDangKy();
      } catch {
        regs = [];
      }
    }
    if (regs.length === 0 && hocKyId) {
      const viewRes = await api.ketQuaDangKyView(hocKyId);
      regs = viewRes.registeredCourses || [];
    }

    if (regs.length === 0) {
      alert("Không tìm thấy lớp đã đăng ký nào trong học kỳ/đợt đang chọn.");
      return;
    }

    if (isUntouchedSamplePlan()) {
      planConfig.courses = [];
    }

    let added = 0;
    let updated = 0;
    for (const reg of regs) {
      const code = reg.courseCode.toUpperCase();
      const groupCode = reg.groupCode || "L01";
      const sessions = Array.isArray(reg.sessions) ? reg.sessions : [];

      let existing = planConfig.courses.find((c) => c.course_code === code);
      if (!existing) {
        planConfig.courses.push({
          course_code: code,
          name: reg.name || code,
          credits: reg.credits ?? null,
          tuition_credits: reg.credits ?? null,
          mon_hoc_id: "",
          enabled: true,
          options: [
            {
              group_code: groupCode,
              priority: 1,
              nlmh_id: "",
              extra_nlmh_ids: [],
              note: `Đã ĐK trên MyBK${reg.ketquaId ? " (ID=" + reg.ketquaId + ")" : ""}`,
              sessions,
            },
          ],
        });
        added += 1;
      } else {
        if (reg.name && (!existing.name || existing.name === code)) {
          existing.name = reg.name;
        }
        if (reg.credits !== null && reg.credits !== undefined) {
          existing.credits = reg.credits;
          existing.tuition_credits = reg.credits;
        }
        const matchOpt = existing.options.find(
          (o) => o.group_code.toUpperCase() === groupCode.toUpperCase()
        );
        if (matchOpt) {
          if (reg.sessions && reg.sessions.length > 0) {
            matchOpt.sessions = reg.sessions;
          }
          let rank = 2;
          for (const opt of existing.options) {
            if (opt === matchOpt) opt.priority = 1;
            else {
              opt.priority = rank;
              rank += 1;
            }
          }
        } else {
          for (const opt of existing.options) {
            opt.priority = Number(opt.priority || 1) + 1;
          }
          existing.options.unshift({
            group_code: groupCode,
            priority: 1,
            nlmh_id: "",
            extra_nlmh_ids: [],
            note: `Đã ĐK trên MyBK${reg.ketquaId ? " (ID=" + reg.ketquaId + ")" : ""}`,
            sessions,
          });
        }
        updated += 1;
      }
    }

    // Assign distinct colors to courses that do not yet have one
    const usedIds = new Set(
      planConfig.courses.map((c) => c.calendar_color_id).filter(Boolean)
    );
    const availableIds = GOOGLE_CALENDAR_COLORS.map((c) => c.id).filter(
      (id) => !usedIds.has(id)
    );
    let colorCursor = 0;
    for (const c of planConfig.courses) {
      if (!c.calendar_color_id) {
        c.calendar_color_id =
          availableIds[colorCursor] ||
          GOOGLE_CALENDAR_COLORS[colorCursor % GOOGLE_CALENDAR_COLORS.length].id;
        colorCursor += 1;
      }
    }

    onPlanEdited();
    activeDotInfo.textContent = `Đã tải ${regs.length} môn đã ĐK (thêm mới ${added}, cập nhật ${updated}) vào lịch!`;
  } catch (err) {
    if (err instanceof SessionExpiredError) {
      await refreshSessionStatus();
    }
    alert(`Không tải được danh sách lớp đã đăng ký: ${err.message}`);
  }
}

function updateActiveDotLabel() {
  if (watchSettings.dotDKId) {
    activeDotInfo.textContent = `Đợt đang chọn: ${
      watchSettings.dotLabel || watchSettings.dotDKId
    } (ID=${watchSettings.dotDKId})`;
  } else {
    activeDotInfo.textContent = "Chưa chọn đợt ĐK";
  }
}

async function searchCourseOnMyBK() {
  const code = searchCourseCode.value.trim().toUpperCase();
  if (!code) return;
  searchStatus.textContent = "Đang tìm...";
  searchResultsBox.classList.remove("hidden");
  searchResultsBox.innerHTML = "<div class='muted-note'>Đang tải từ MyBK...</div>";

  try {
    await ensureDotActivated(watchSettings.dotDKId, watchSettings.dotDKHocVienId);
    const courses = await api.searchMonHoc(code);
    if (!courses.length) {
      searchResultsBox.innerHTML = `<div class='muted-note'>Không tìm thấy môn ${escapeHtml(
        code
      )} trong đợt ĐK này.</div>`;
      searchStatus.textContent = "";
      return;
    }

    searchResultsBox.innerHTML = "";
    for (const c of courses) {
      const groups = await api.getNhomLop(c.monHocId);
      const box = document.createElement("div");
      box.className = "sr-course";

      const head = document.createElement("div");
      head.className = "row";
      head.innerHTML = `<strong>${escapeHtml(c.courseCode || code)}</strong> — <span>${escapeHtml(
        c.name
      )}</span> <span class="muted-note">(monHocId=${escapeHtml(c.monHocId)})</span>`;

      const addAllBtn = document.createElement("button");
      addAllBtn.type = "button";
      addAllBtn.className = "btn sm primary";
      addAllBtn.textContent = "+ Thêm môn & các nhóm";
      addAllBtn.addEventListener("click", () => {
        importCourseFromSearch(c, groups);
      });
      head.appendChild(addAllBtn);
      box.appendChild(head);

      for (const g of groups) {
        const row = document.createElement("div");
        row.className = "sr-group-row";
        const slotStr =
          g.capacity !== null
            ? `${g.enrolled}/${g.capacity} (còn ${g.remaining})`
            : "không rõ sĩ số";
        row.innerHTML = `<span>Nhóm <b>${escapeHtml(
          g.groupCode || "?"
        )}</b> • Sĩ số: ${escapeHtml(slotStr)} • NLMHId=${escapeHtml(
          g.nlmhId || "ẩn"
        )}</span>`;

        const addGrpBtn = document.createElement("button");
        addGrpBtn.type = "button";
        addGrpBtn.className = "btn sm";
        addGrpBtn.textContent = "+ Thêm nhóm này";
        addGrpBtn.addEventListener("click", () => {
          importCourseFromSearch(c, [g]);
        });
        row.appendChild(addGrpBtn);
        box.appendChild(row);
      }

      searchResultsBox.appendChild(box);
    }
    searchStatus.textContent = `Tìm thấy ${courses.length} môn`;
  } catch (err) {
    searchStatus.textContent = "";
    searchResultsBox.innerHTML = `<div class='muted-note'>Lỗi: ${escapeHtml(
      err.message
    )}</div>`;
  }
}

function importCourseFromSearch(courseMeta, groupsToImport) {
  const code = (courseMeta.courseCode || searchCourseCode.value).trim().toUpperCase();
  let existing = planConfig.courses.find((c) => c.course_code === code);
  if (!existing) {
    existing = {
      course_code: code,
      name: courseMeta.name || code,
      mon_hoc_id: courseMeta.monHocId || "",
      enabled: true,
      options: [],
    };
    planConfig.courses.push(existing);
  } else if (courseMeta.monHocId) {
    existing.mon_hoc_id = courseMeta.monHocId;
  }

  for (const g of groupsToImport) {
    if (!g.groupCode && !g.nlmhId) continue;
    const dup = existing.options.find(
      (o) =>
        (g.nlmhId && o.nlmh_id === g.nlmhId) ||
        (g.groupCode && o.group_code.toUpperCase() === g.groupCode.toUpperCase())
    );
    if (dup) {
      if (g.nlmhId) dup.nlmh_id = g.nlmhId;
      continue;
    }
    existing.options.push({
      group_code: g.groupCode || `N${existing.options.length + 1}`,
      priority: existing.options.length + 1,
      nlmh_id: g.nlmhId || "",
      extra_nlmh_ids: [],
      note: "",
      sessions:
        g.inferredSessions && g.inferredSessions.length > 0
          ? g.inferredSessions
          : [
              {
                day: 2,
                start_period: 2,
                end_period: 4,
                weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
                room: "",
                kind: "LT",
              },
            ],
    });
  }

  saveAllState();
  renderCourses();
  runGeneratePlans();
  renderWatchStatusTable();
}

async function syncCourseIdsFromMyBK() {
  try {
    await ensureDotActivated(watchSettings.dotDKId, watchSettings.dotDKHocVienId);
    let updated = 0;
    for (const c of planConfig.courses) {
      if (!c.mon_hoc_id) {
        const res = await api.searchMonHoc(c.course_code);
        const found = res.find((r) => r.courseCode === c.course_code) || res[0];
        if (found) {
          c.mon_hoc_id = found.monHocId;
          updated += 1;
        }
      }
      if (c.mon_hoc_id) {
        const liveGroups = await api.getNhomLop(c.mon_hoc_id);
        for (const opt of c.options) {
          const match = liveGroups.find(
            (lg) => lg.groupCode.toUpperCase() === opt.group_code.toUpperCase()
          );
          if (match && match.nlmhId && opt.nlmh_id !== match.nlmhId) {
            opt.nlmh_id = match.nlmhId;
            updated += 1;
          }
        }
      }
    }
    await saveAllState();
    renderCourses();
    alert(`Đã đồng bộ xong (${updated} mã được cập nhật).`);
  } catch (err) {
    alert(`Đồng bộ thất bại: ${err.message}`);
  }
}

function renderCourses() {
  coursesContainer.innerHTML = "";
  planConfig.courses.forEach((course, ci) => {
    const card = document.createElement("div");
    card.className = "course-card";
    card.dataset.ci = String(ci);

    const headRow = document.createElement("div");
    headRow.className = "row";

    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = course.enabled !== false;
    chk.title = "Bật/tắt canh môn này";
    chk.addEventListener("change", () => {
      course.enabled = chk.checked;
      onPlanEdited();
    });

    const inpCode = document.createElement("input");
    inpCode.type = "text";
    inpCode.className = "w-code";
    inpCode.value = course.course_code;
    inpCode.placeholder = "Mã môn";
    inpCode.addEventListener("input", () => {
      course.course_code = inpCode.value.trim().toUpperCase();
      onPlanEdited(false);
    });

    const inpName = document.createElement("input");
    inpName.type = "text";
    inpName.className = "grow";
    inpName.value = course.name || "";
    inpName.placeholder = "Tên môn học";
    inpName.addEventListener("input", () => {
      course.name = inpName.value;
      saveAllState();
    });

    const inpMonId = document.createElement("input");
    inpMonId.type = "text";
    inpMonId.className = "w-id";
    inpMonId.value = course.mon_hoc_id || "";
    inpMonId.placeholder = "monHocId";
    inpMonId.title = "Tự điền khi tìm/chạy tool";
    inpMonId.addEventListener("input", () => {
      course.mon_hoc_id = inpMonId.value.trim();
      saveAllState();
    });

    const inpCredits = document.createElement("input");
    inpCredits.type = "number";
    inpCredits.className = "w-num";
    inpCredits.min = "0";
    inpCredits.step = "0.5";
    inpCredits.value =
      course.credits !== null && course.credits !== undefined
        ? String(course.credits)
        : "";
    inpCredits.placeholder = "TC";
    inpCredits.title = "Số tín chỉ";
    inpCredits.addEventListener("input", () => {
      const val = inpCredits.value.trim();
      course.credits = val === "" ? null : Number.parseFloat(val);
      course.tuition_credits = course.credits;
      saveAllState();
    });

    const btnDelCourse = document.createElement("button");
    btnDelCourse.type = "button";
    btnDelCourse.className = "btn sm danger";
    btnDelCourse.textContent = "Xóa";
    btnDelCourse.addEventListener("click", () => {
      planConfig.courses.splice(ci, 1);
      onPlanEdited();
    });

    headRow.append(chk, inpCode, inpName, inpCredits, inpMonId, btnDelCourse);
    card.appendChild(headRow);

    course.options.forEach((group, gi) => {
      const gBox = document.createElement("div");
      gBox.className = "group-box";

      const gRow = document.createElement("div");
      gRow.className = "row";

      const lblGrp = document.createElement("span");
      lblGrp.className = "muted-note";
      lblGrp.textContent = "Nhóm:";

      const inpGrp = document.createElement("input");
      inpGrp.type = "text";
      inpGrp.className = "w-code";
      inpGrp.style.width = "64px";
      inpGrp.value = group.group_code;
      inpGrp.addEventListener("input", () => {
        group.group_code = inpGrp.value.trim().toUpperCase();
        onPlanEdited(false);
      });

      const lblPri = document.createElement("span");
      lblPri.className = "muted-note";
      lblPri.textContent = "NV:";

      const inpPri = document.createElement("input");
      inpPri.type = "number";
      inpPri.className = "w-num";
      inpPri.min = "1";
      inpPri.value = String(group.priority || 1);
      inpPri.addEventListener("input", () => {
        group.priority = Math.max(1, Number.parseInt(inpPri.value || "1", 10));
        onPlanEdited(false);
      });

      const inpNlmh = document.createElement("input");
      inpNlmh.type = "text";
      inpNlmh.className = "w-id";
      inpNlmh.value = group.nlmh_id || "";
      inpNlmh.placeholder = "NLMHId";
      inpNlmh.addEventListener("input", () => {
        group.nlmh_id = inpNlmh.value.trim();
        saveAllState();
      });

      const btnDelGrp = document.createElement("button");
      btnDelGrp.type = "button";
      btnDelGrp.className = "btn sm danger";
      btnDelGrp.textContent = "Xóa nhóm";
      btnDelGrp.addEventListener("click", () => {
        course.options.splice(gi, 1);
        onPlanEdited();
      });

      gRow.append(lblGrp, inpGrp, lblPri, inpPri, inpNlmh, btnDelGrp);
      gBox.appendChild(gRow);

      (group.sessions || []).forEach((sess, si) => {
        const sRow = document.createElement("div");
        sRow.className = "session-row";

        const selDay = document.createElement("select");
        for (const d of [2, 3, 4, 5, 6, 7]) {
          const o = document.createElement("option");
          o.value = String(d);
          o.textContent = `Thứ ${d}`;
          if (Number(sess.day) === d) o.selected = true;
          selDay.appendChild(o);
        }
        selDay.addEventListener("change", () => {
          sess.day = Number.parseInt(selDay.value, 10);
          onPlanEdited(false);
        });

        const inpStart = document.createElement("input");
        inpStart.type = "number";
        inpStart.className = "w-num";
        inpStart.min = "1";
        inpStart.max = "16";
        inpStart.value = String(sess.start_period);
        inpStart.addEventListener("input", () => {
          sess.start_period = Number.parseInt(inpStart.value || "1", 10);
          onPlanEdited(false);
        });

        const dash = document.createElement("span");
        dash.textContent = "-";

        const inpEnd = document.createElement("input");
        inpEnd.type = "number";
        inpEnd.className = "w-num";
        inpEnd.min = "1";
        inpEnd.max = "16";
        inpEnd.value = String(sess.end_period);
        inpEnd.addEventListener("input", () => {
          sess.end_period = Number.parseInt(inpEnd.value || "1", 10);
          onPlanEdited(false);
        });

        const selKind = document.createElement("select");
        for (const k of ["LT", "BT", "TN"]) {
          const o = document.createElement("option");
          o.value = k;
          o.textContent = k;
          if ((sess.kind || "LT") === k) o.selected = true;
          selKind.appendChild(o);
        }
        selKind.addEventListener("change", () => {
          sess.kind = selKind.value;
          onPlanEdited(false);
        });

        const inpRoom = document.createElement("input");
        inpRoom.type = "text";
        inpRoom.style.width = "64px";
        inpRoom.value = sess.room || "";
        inpRoom.placeholder = "Phòng";
        inpRoom.addEventListener("input", () => {
          sess.room = inpRoom.value.trim();
          onPlanEdited(false);
        });

        const inpWeeks = document.createElement("input");
        inpWeeks.type = "text";
        inpWeeks.style.width = "74px";
        inpWeeks.value = formatWeeks(sess.weeks);
        inpWeeks.placeholder = "Tuần 1-15";
        inpWeeks.addEventListener("input", () => {
          sess.weeks = parseWeeksString(inpWeeks.value);
          onPlanEdited(false);
        });

        const btnDelSess = document.createElement("button");
        btnDelSess.type = "button";
        btnDelSess.className = "btn sm danger";
        btnDelSess.textContent = "×";
        btnDelSess.addEventListener("click", () => {
          group.sessions.splice(si, 1);
          onPlanEdited();
        });

        sRow.append(selDay, inpStart, dash, inpEnd, selKind, inpRoom, inpWeeks, btnDelSess);
        gBox.appendChild(sRow);
      });

      const btnAddSess = document.createElement("button");
      btnAddSess.type = "button";
      btnAddSess.className = "btn sm";
      btnAddSess.style.marginTop = "6px";
      btnAddSess.textContent = "+ Thêm buổi học";
      btnAddSess.addEventListener("click", () => {
        group.sessions.push({
          day: 5,
          start_period: 7,
          end_period: 8,
          weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
          room: "",
          kind: "BT",
        });
        onPlanEdited();
      });
      gBox.appendChild(btnAddSess);
      card.appendChild(gBox);
    });

    const btnAddGrp = document.createElement("button");
    btnAddGrp.type = "button";
    btnAddGrp.className = "btn sm";
    btnAddGrp.textContent = "+ Thêm nhóm dự phòng";
    btnAddGrp.addEventListener("click", () => {
      course.options.push({
        group_code: `L0${course.options.length + 1}`,
        priority: course.options.length + 1,
        nlmh_id: "",
        extra_nlmh_ids: [],
        note: "",
        sessions: [
          {
            day: 2,
            start_period: 2,
            end_period: 4,
            weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
            room: "",
            kind: "LT",
          },
        ],
      });
      onPlanEdited();
    });
    card.appendChild(btnAddGrp);
    coursesContainer.appendChild(card);
  });
}

function onPlanEdited(rerenderList = true) {
  saveAllState();
  if (rerenderList) renderCourses();
  runGeneratePlans();
  renderWatchStatusTable();
}

function runGeneratePlans() {
  generatedPlans = generateValidSchedules(planConfig.courses, {
    avoidPeriod1: optAvoidP1.checked,
    avoidSaturday: optAvoidSat.checked,
    preferFewestDays: optFewestDays.checked,
    maxResults: 30,
  });

  planSelect.innerHTML = '<option value="-1">Xem trước nhóm ưu tiên 1 (hiện tại)</option>';
  generatedPlans.forEach((p, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    const summary = p.selections
      .map((x) => `${x.course_code}(${x.group_code})`)
      .join(", ");
    opt.textContent = `Phương án #${idx + 1} [NV=${p.score}, ${p.days_count} ngày]: ${summary}`;
    planSelect.appendChild(opt);
  });

  if (generatedPlans.length > 0) {
    planSelect.value = "0";
  } else {
    planSelect.value = "-1";
  }
  renderTimetable();
}

function applySelectedPlanToPriority() {
  const idx = Number.parseInt(planSelect.value, 10);
  if (idx < 0 || !generatedPlans[idx]) return;
  const chosen = generatedPlans[idx];
  for (const selItem of chosen.selections) {
    const course = planConfig.courses.find((c) => c.course_code === selItem.course_code);
    if (!course) continue;
    let rank = 2;
    for (const opt of course.options) {
      if (opt.group_code === selItem.group_code) {
        opt.priority = 1;
      } else {
        opt.priority = rank;
        rank += 1;
      }
    }
  }
  planConfig.selected_plan_index = idx;
  onPlanEdited();
}

function getActiveTimetableItems() {
  const idx = Number.parseInt(planSelect.value, 10);
  if (idx >= 0 && generatedPlans[idx]) {
    return generatedPlans[idx].selections;
  }
  return planConfig.courses
    .filter((c) => c.enabled !== false && c.options.length > 0)
    .map((c) => {
      const best = [...c.options].sort((a, b) => a.priority - b.priority)[0];
      return {
        course_code: c.course_code,
        course_name: c.name || "",
        credits: c.credits ?? null,
        tuition_credits: c.tuition_credits ?? c.credits ?? null,
        calendar_color_id: c.calendar_color_id || "",
        group_code: best.group_code,
        sessions: best.sessions || [],
      };
    });
}

function renderTimetable() {
  const idx = Number.parseInt(planSelect.value, 10);
  const items = getActiveTimetableItems();
  if (idx >= 0 && generatedPlans[idx]) {
    planMeta.textContent = `Tìm thấy ${generatedPlans.length} phương án hợp lệ • Phương án #${
      idx + 1
    }: tổng NV = ${generatedPlans[idx].score}, số ngày học = ${
      generatedPlans[idx].days_count
    }`;
  } else {
    planMeta.textContent =
      generatedPlans.length === 0
        ? "⚠️ Chưa tìm thấy tổ hợp nào không trùng lịch theo bộ lọc hiện tại (đang hiển thị NV1)."
        : "Đang xem các nhóm NV1 hiện tại.";
  }

  const colorMap = {};
  items.forEach((it, i) => {
    if (it.calendar_color_id) {
      const info = getCourseColorInfo(it.calendar_color_id);
      colorMap[it.course_code] = { bg: info.hex, fg: info.textHex };
    } else {
      colorMap[it.course_code] = { bg: COLORS[i % COLORS.length], fg: "#0b1220" };
    }
  });

  const grid = {};
  for (let d = 2; d <= 7; d += 1) {
    grid[d] = {};
    for (let p = 1; p <= 16; p += 1) grid[d][p] = [];
  }

  for (const it of items) {
    for (const s of it.sessions || []) {
      for (let p = Number(s.start_period); p <= Number(s.end_period); p += 1) {
        if (grid[s.day] && grid[s.day][p]) {
          grid[s.day][p].push({
            course_code: it.course_code,
            course_name: it.course_name || "",
            group_code: it.group_code,
            kind: s.kind || "LT",
            room: s.room || "",
            weeks: formatWeeks(s.weeks),
            session: s,
          });
        }
      }
    }
  }

  let html = '<table class="tkb"><thead><tr><th>Tiết</th>';
  for (let d = 2; d <= 7; d += 1) html += `<th>Thứ ${d}</th>`;
  html += "</tr></thead><tbody>";

  for (let p = 1; p <= 16; p += 1) {
    const cls = p === 7 || p === 13 ? ' class="sep-row"' : "";
    html += `<tr${cls}><td class="period-col">${p}</td>`;
    for (let d = 2; d <= 7; d += 1) {
      const entries = grid[d][p];
      const pills = entries
        .map((e, eIdx) => {
          const hasRealConflict = entries.some(
            (other, oIdx) => oIdx !== eIdx && sessionsConflict(e.session, other.session)
          );
          const pCls = hasRealConflict ? "slot-pill slot-conflict" : "slot-pill";
          const cStyle = colorMap[e.course_code] || { bg: "#38bdf8", fg: "#0b1220" };
          const bg = hasRealConflict
            ? ""
            : `style="background:${cStyle.bg};color:${cStyle.fg};"`;
          const wTxt = e.weeks ? `w:${e.weeks}` : "";
          const metaTxt = [e.room, wTxt].filter(Boolean).join(" | ");
          const showName =
            e.course_name && e.course_name.toUpperCase() !== e.course_code.toUpperCase();
          const tooltip = [
            `${e.course_code}${showName ? " - " + e.course_name : ""}`,
            `Nhóm ${e.group_code} [${e.kind}]`,
            metaTxt,
          ]
            .filter(Boolean)
            .join(" • ");
          return `<div class="${pCls}" ${bg} title="${escapeHtml(tooltip)}">
            <div class="slot-title">${escapeHtml(e.course_code)} (${escapeHtml(
              e.group_code
            )}) [${escapeHtml(e.kind)}]</div>
            ${showName ? `<div class="slot-name">${escapeHtml(e.course_name)}</div>` : ""}
            ${metaTxt ? `<div class="slot-meta">${escapeHtml(metaTxt)}</div>` : ""}
          </div>`;
        })
        .join("");
      html += `<td>${pills}</td>`;
    }
    html += "</tr>";
  }
  html += "</tbody></table>";
  timetableWrap.innerHTML = html;
}

function renderWatchStatusTable(liveStatuses = null) {
  const rows = liveStatuses
    ? liveStatuses
    : planConfig.courses
        .filter((c) => c.enabled !== false)
        .map((c) => ({
          courseCode: c.course_code,
          name: c.name || "",
          status: "pending",
          registeredGroup: "",
          liveSlots: [],
          message: `Dự phòng: ${c.options.map((o) => o.group_code).join(", ")}`,
        }));

  watchStatusBody.innerHTML = "";
  for (const r of rows) {
    const tr = document.createElement("tr");
    const slotsTxt =
      r.liveSlots && r.liveSlots.length > 0
        ? r.liveSlots
            .map((s) =>
              s.capacity !== null
                ? `${s.groupCode}: ${s.enrolled}/${s.capacity}`
                : s.groupCode
            )
            .join(" • ")
        : r.message || "";

    let badgeHtml = '<span class="badge">⏳ Đang chờ</span>';
    if (r.status === "registered") {
      badgeHtml = `<span class="badge ok">✅ Đã ĐK (${escapeHtml(
        r.registeredGroup
      )})</span>`;
    } else if (r.status === "dropped") {
      const grpSuffix = r.registeredGroup ? ` (${escapeHtml(r.registeredGroup)})` : "";
      badgeHtml = `<span class="badge warn">🗑️ Đã hủy ĐK${grpSuffix}</span>`;
    } else if (r.status === "drop_failed") {
      badgeHtml = '<span class="badge err">❌ Lỗi hủy ĐK</span>';
    } else if (r.status === "skipped") {
      badgeHtml = '<span class="badge err">⚠️ Bỏ qua</span>';
    } else if (activeWatcher) {
      badgeHtml = '<span class="badge checking">🔄 Đang canh</span>';
    }

    tr.innerHTML = `
      <td><b>${escapeHtml(r.courseCode)}</b></td>
      <td>${escapeHtml(r.name)}</td>
      <td>${escapeHtml(slotsTxt)}</td>
      <td>${badgeHtml}</td>
    `;
    watchStatusBody.appendChild(tr);
  }
}

async function startWatching() {
  if (activeWatcher) return;
  const preset = SPEED_PRESETS[watchSettings.speedPreset] || SPEED_PRESETS.safe;

  if (watchSettings.autoDropUnlisted && !watchSettings.dryRun) {
    const desiredCodes = planConfig.courses
      .filter((c) => c && c.enabled !== false && String(c.course_code || "").trim())
      .map((c) => String(c.course_code).trim().toUpperCase());
    if (desiredCodes.length === 0) {
      alert(
        "Danh sách nguyện vọng đang trống — hãy bật ít nhất 1 môn trước khi dùng tính năng tự hủy môn ngoài nguyện vọng."
      );
      return;
    }
    const ok = confirm(
      `Bạn đang bật tự động hủy các môn ĐÃ ĐĂNG KÝ trên MyBK nếu KHÔNG có trong danh sách nguyện vọng đang bật (${desiredCodes.join(
        ", "
      )}).\n\nBạn có thể bật "Chạy thử (Dry-run)" để xem trước danh sách sẽ hủy.\n\nTiếp tục bắt đầu canh slot và tự hủy môn ngoài nguyện vọng?`
    );
    if (!ok) return;
  }

  activeWatcher = new CourseWatcher({
    api,
    courses: planConfig.courses,
    settings: {
      dotDKId: watchSettings.dotDKId,
      dotDKHocVienId: watchSettings.dotDKHocVienId,
      minIntervalSec: preset.minIntervalSec,
      maxIntervalSec: preset.maxIntervalSec,
      autoConfirm: watchSettings.autoConfirm,
      dryRun: watchSettings.dryRun,
      autoDropUnlisted: Boolean(watchSettings.autoDropUnlisted),
    },
    onStatusChange: (statuses) => renderWatchStatusTable(statuses),
    onEvent: async (ev) => {
      appendLog(ev.type || "INFO", ev.message);
      if (ev.type === "SUCCESS" || ev.type === "DROPPED") {
        if (watchSettings.soundNotify) {
          ext.playChime("success");
          ext.notify(
            ev.type === "DROPPED" ? "Tự động hủy môn MyBK" : "Trợ lý ĐKMH MyBK",
            ev.message
          );
        }
        if (watchSettings.telegramBotToken && watchSettings.telegramChatId) {
          ext.sendTelegram(
            watchSettings.telegramBotToken,
            watchSettings.telegramChatId,
            `[MyBK ĐKMH] ${ev.message}`
          );
        }
      } else if (ev.type === "SESSION_EXPIRED") {
        ext.setBadge("SSO!", "#ef4444");
        refreshSessionStatus();
        if (watchSettings.soundNotify) {
          ext.playChime("alert");
          ext.notify("Phiên MyBK hết hạn", ev.message);
        }
        if (watchSettings.telegramBotToken && watchSettings.telegramChatId) {
          ext.sendTelegram(
            watchSettings.telegramBotToken,
            watchSettings.telegramChatId,
            `[CẢNH BÁO MyBK] ${ev.message}`
          );
        }
      } else if (ev.type === "COMPLETE") {
        ext.setBadge("OK", "#16a34a");
        if (watchSettings.soundNotify) {
          ext.playChime("success");
          ext.notify("Hoàn tất ĐKMH", ev.message);
        }
      }
    },
  });

  keepalivePort = ext.connectKeepalive("watcher-keepalive");
  watchStateBadge.className = "badge running";
  watchStateBadge.textContent = watchSettings.dryRun ? "Đang chạy thử..." : "Đang canh slot...";
  btnStartWatch.disabled = true;
  btnStopWatch.disabled = false;
  ext.setBadge("RUN", "#0284c7");
  appendLog(
    "INFO",
    `Bắt đầu canh slot (${watchSettings.dryRun ? "Dry-run" : "Chế độ thật"}, ${
      preset.minIntervalSec
    }-${preset.maxIntervalSec}s/lần${
      watchSettings.autoDropUnlisted ? ", Tự hủy môn ngoài NV" : ""
    }).`
  );

  try {
    await activeWatcher.start();
  } finally {
    activeWatcher = null;
    if (keepalivePort) {
      try {
        keepalivePort.disconnect();
      } catch {
        // ignore
      }
      keepalivePort = null;
    }
    watchStateBadge.className = "badge";
    watchStateBadge.textContent = "Đang dừng";
    btnStartWatch.disabled = false;
    btnStopWatch.disabled = true;
    ext.setBadge("");
  }
}

function stopWatching() {
  if (activeWatcher) {
    activeWatcher.stop();
    appendLog("INFO", "Đã dừng canh slot theo yêu cầu.");
  }
}

// Event bindings (strict CSP: no inline HTML handlers)
document.getElementById("btnCheckSession").addEventListener("click", refreshSessionStatus);
document.getElementById("btnOpenMyBK").addEventListener("click", () => {
  ext.openOrFocusTab(MYBK_DKMH_URL);
});
document.getElementById("btnGrantPerm").addEventListener("click", async () => {
  await ext.requestHostPermission();
  await refreshSessionStatus();
});

document.getElementById("btnLoadPeriods").addEventListener("click", loadSemestersAndPeriods);
document.getElementById("btnLoadRegistered").addEventListener("click", loadRegisteredCoursesIntoPlanner);
hocKySelect.addEventListener("change", async () => {
  watchSettings.hocKyId = hocKySelect.value;
  watchSettings.dotDKId = "";
  watchSettings.dotDKHocVienId = "";
  watchSettings.dotLabel = "";
  activatedDotId = "";
  if (hocKySelect.value) {
    await api.ketQuaDangKyView(hocKySelect.value);
    await loadDotDkForSemester(hocKySelect.value);
  }
  await saveAllState();
});
dotDkSelect.addEventListener("change", async () => {
  if (!dotDkSelect.value) return;
  try {
    const picked = JSON.parse(dotDkSelect.value);
    watchSettings.dotDKId = picked.dotDKId;
    watchSettings.dotDKHocVienId = picked.dotDKHocVienId;
    watchSettings.dotLabel = picked.label;
    activatedDotId = "";
    updateActiveDotLabel();
    await saveAllState();
    await ensureDotActivated(picked.dotDKId, picked.dotDKHocVienId);
  } catch {
    // ignore
  }
});

for (const btn of document.querySelectorAll(".tab-btn")) {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(target === "watch" ? "tabWatch" : "tabPlan").classList.add("active");
  });
}

document.getElementById("btnSearchCourse").addEventListener("click", searchCourseOnMyBK);
searchCourseCode.addEventListener("keydown", (e) => {
  if (e.key === "Enter") searchCourseOnMyBK();
});
document.getElementById("btnSyncIds").addEventListener("click", syncCourseIdsFromMyBK);

document.getElementById("btnAddCourse").addEventListener("click", () => {
  planConfig.courses.push({
    course_code: "CO0000",
    name: "Môn học mới",
    mon_hoc_id: "",
    enabled: true,
    options: [
      {
        group_code: "L01",
        priority: 1,
        nlmh_id: "",
        extra_nlmh_ids: [],
        note: "",
        sessions: [
          {
            day: 2,
            start_period: 2,
            end_period: 4,
            weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
            room: "",
            kind: "LT",
          },
        ],
      },
    ],
  });
  onPlanEdited();
});

document.getElementById("btnResetSample").addEventListener("click", () => {
  planConfig = createDefaultSamplePlan();
  onPlanEdited();
});

document.getElementById("btnExportJson").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(planConfig, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "mybk-plan.json";
  a.click();
  URL.revokeObjectURL(url);
});

const fileImportInput = document.getElementById("fileImportInput");
document.getElementById("btnImportJson").addEventListener("click", () => {
  fileImportInput.click();
});
fileImportInput.addEventListener("change", async () => {
  const file = fileImportInput.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (Array.isArray(parsed.courses)) {
      planConfig = parsed;
      onPlanEdited();
    }
  } catch (err) {
    alert(`File JSON không hợp lệ: ${err.message}`);
  }
  fileImportInput.value = "";
});

function getDefaultWeek1MondayStr() {
  const today = new Date();
  const nextMon = snapToMonday(
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(
      today.getDate()
    ).padStart(2, "0")}`
  );
  return `${nextMon.getUTCFullYear()}-${String(nextMon.getUTCMonth() + 1).padStart(
    2,
    "0"
  )}-${String(nextMon.getUTCDate()).padStart(2, "0")}`;
}

function getEffectiveGoogleClientId() {
  return (
    gcalClientId.value.trim() ||
    watchSettings.gcalClientId ||
    DEFAULT_GOOGLE_CLIENT_ID
  );
}

function isGoogleTokenValid() {
  return Boolean(
    googleAuth.accessToken && Date.now() < Number(googleAuth.expiresAt || 0) - 60000
  );
}

function renderGoogleAuthBar() {
  if (isGoogleTokenValid()) {
    const label = googleAuth.email
      ? `${googleAuth.name || googleAuth.email} (${googleAuth.email})`
      : "Đã đăng nhập Google";
    gcalAccountText.textContent = `🟢 ${label}`;
    btnGoogleSignIn.textContent = "Đổi tài khoản";
    btnGoogleSignOut.classList.remove("hidden");
  } else {
    gcalAccountText.textContent = "Chưa đăng nhập tài khoản Google";
    btnGoogleSignIn.textContent = "🔑 Đăng nhập Google";
    btnGoogleSignOut.classList.add("hidden");
  }
}

function renderGcalColorList() {
  gcalColorList.innerHTML = "";
  const activeCourses = planConfig.courses.filter(
    (c) => c.enabled !== false && c.options && c.options.length > 0
  );
  if (activeCourses.length === 0) {
    gcalColorList.innerHTML = '<div class="muted-note">Chưa có môn học nào đang bật.</div>';
    return;
  }

  activeCourses.forEach((course, idx) => {
    if (!course.calendar_color_id) {
      course.calendar_color_id =
        GOOGLE_CALENDAR_COLORS[idx % GOOGLE_CALENDAR_COLORS.length].id;
    }
    const row = document.createElement("div");
    row.className = "gcal-color-row";

    const lbl = document.createElement("span");
    lbl.className = "gcal-course-label";
    lbl.title = `${course.course_code} - ${course.name || ""}`;
    lbl.innerHTML = `<b>${escapeHtml(course.course_code)}</b> ${escapeHtml(
      course.name || ""
    )}`;

    const swatches = document.createElement("div");
    swatches.className = "gcal-swatches";
    for (const color of GOOGLE_CALENDAR_COLORS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        course.calendar_color_id === color.id
          ? "color-swatch active"
          : "color-swatch";
      btn.style.backgroundColor = color.hex;
      btn.title = color.name;
      btn.addEventListener("click", () => {
        course.calendar_color_id = color.id;
        saveAllState();
        renderGcalColorList();
        runGeneratePlans();
        refreshGcalPreview();
      });
      swatches.appendChild(btn);
    }

    row.append(lbl, swatches);
    gcalColorList.appendChild(row);
  });
}

async function ensureGoogleSignedIn(forcePrompt = false) {
  const clientId = getEffectiveGoogleClientId();
  if (!clientId) {
    gcalOauthSetup.open = true;
    gcalClientId.focus();
    throw new Error(
      "Chưa có Google OAuth Client ID. Hãy dán Client ID vào mục Cấu hình bên dưới (hoặc dùng nút Tải file .ics)."
    );
  }
  if (!forcePrompt && isGoogleTokenValid()) {
    return googleAuth.accessToken;
  }

  const redirectUri = ext.getOAuthRedirectUrl();
  const authUrl = buildGoogleOAuthUrl({ clientId, redirectUri });
  gcalStatus.textContent = "Đang mở cửa sổ đăng nhập Google...";
  const redirectedTo = await ext.launchWebAuthFlow(authUrl, redirectUri);
  const { accessToken, expiresInSec, error } = extractAuthFromRedirect(redirectedTo);
  if (error) {
    throw new Error(`Google từ chối cấp quyền (${error}).`);
  }
  if (!accessToken) {
    throw new Error("Không lấy được Access Token từ Google OAuth.");
  }

  let profile = { email: "", name: "" };
  try {
    profile = await fetchGoogleUserInfo({ accessToken });
  } catch {
    // Non-critical if calendar scope succeeded without userinfo
  }

  googleAuth = {
    accessToken,
    expiresAt: Date.now() + expiresInSec * 1000,
    email: profile.email || "",
    name: profile.name || "",
  };
  await saveAllState();
  renderGoogleAuthBar();
  return accessToken;
}

function refreshGcalPreview() {
  const items = getActiveTimetableItems();
  const week1 = gcalWeek1Date.value || getDefaultWeek1MondayStr();
  const calName = gcalCalendarName.value.trim() || "MyBK_TKB";
  const events = buildCalendarEvents(items, {
    semesterWeek1Monday: week1,
    calendarName: calName,
  });
  if (events.length === 0) {
    gcalPreviewSummary.textContent =
      "Chưa có buổi học hợp lệ nào để xuất (hãy kiểm tra Thứ/Tiết của các môn).";
    return events;
  }
  const sample = events[0];
  gcalPreviewSummary.textContent =
    `Sẽ tạo ${events.length} chuỗi sự kiện cho ${items.length} môn vào lịch "${calName}".\n\n` +
    `Ví dụ sự kiện đầu tiên:\n` +
    `• Tiêu đề: ${sample.summary}\n` +
    `• Phòng: ${sample.location || "(trống)"} • Bắt đầu: ${sample.startDateTime.slice(0, 16)}\n` +
    `• Mô tả:\n${sample.description}`;
  return events;
}

function openGcalModal() {
  if (!gcalWeek1Date.value) {
    gcalWeek1Date.value = watchSettings.gcalWeek1Date || getDefaultWeek1MondayStr();
  }
  if (!gcalCalendarName.value) {
    gcalCalendarName.value =
      watchSettings.gcalCalendarName || suggestCalendarName(watchSettings.dotLabel);
  }
  gcalClientId.value = watchSettings.gcalClientId || DEFAULT_GOOGLE_CLIENT_ID;
  gcalRedirectUri.value = ext.getOAuthRedirectUrl() || "(Không khả dụng trên trình duyệt này)";
  if (DEFAULT_GOOGLE_CLIENT_ID) {
    gcalOauthSetup.classList.add("hidden");
  } else {
    gcalOauthSetup.classList.remove("hidden");
    gcalOauthSetup.open = !getEffectiveGoogleClientId();
  }
  gcalStatus.textContent = "";
  renderGoogleAuthBar();
  renderGcalColorList();
  refreshGcalPreview();
  gcalModal.classList.remove("hidden");
}

document.getElementById("btnOpenGcalModal").addEventListener("click", openGcalModal);
document.getElementById("btnCloseGcalModal").addEventListener("click", () => {
  gcalModal.classList.add("hidden");
});
gcalModal.addEventListener("click", (e) => {
  if (e.target === gcalModal) gcalModal.classList.add("hidden");
});

btnGoogleSignIn.addEventListener("click", async () => {
  try {
    await ensureGoogleSignedIn(true);
    gcalStatus.textContent = "✅ Đăng nhập tài khoản Google thành công!";
  } catch (err) {
    gcalStatus.textContent = `Lỗi đăng nhập: ${err.message}`;
  }
});

btnGoogleSignOut.addEventListener("click", async () => {
  googleAuth = { accessToken: "", expiresAt: 0, email: "", name: "" };
  await saveAllState();
  renderGoogleAuthBar();
  gcalStatus.textContent = "Đã đăng xuất khỏi tài khoản Google.";
});

document.getElementById("btnAutoColors").addEventListener("click", () => {
  assignDistinctCourseColors(planConfig.courses);
  saveAllState();
  renderGcalColorList();
  runGeneratePlans();
  refreshGcalPreview();
});

document.getElementById("btnCopyRedirectUri").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(gcalRedirectUri.value);
    gcalStatus.textContent = "Đã copy Redirect URI!";
  } catch {
    gcalRedirectUri.select();
  }
});

gcalWeek1Date.addEventListener("change", () => {
  watchSettings.gcalWeek1Date = gcalWeek1Date.value;
  saveAllState();
  refreshGcalPreview();
});
gcalCalendarName.addEventListener("input", () => {
  watchSettings.gcalCalendarName = gcalCalendarName.value.trim();
  saveAllState();
  refreshGcalPreview();
});
gcalClientId.addEventListener("input", () => {
  watchSettings.gcalClientId = gcalClientId.value.trim();
  saveAllState();
});

document.getElementById("btnGcalDownloadIcs").addEventListener("click", async () => {
  const calName = gcalCalendarName.value.trim() || "MyBK_TKB";
  const events = refreshGcalPreview();
  if (events.length === 0) return;

  const icsText = generateIcsContent(events, calName);
  const blob = new Blob([icsText], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${calName}.ics`;
  a.click();
  URL.revokeObjectURL(url);

  gcalStatus.textContent = `Đã tải xuống ${calName}.ics (${events.length} chuỗi sự kiện). Trên trang Google Calendar vừa mở, bạn chọn file .ics và bấm Nhập!`;
  await ext.openOrFocusTab("https://calendar.google.com/calendar/u/0/r/settings/export");
});

document.getElementById("btnGcalCleanPrimary").addEventListener("click", async () => {
  const items = getActiveTimetableItems();
  const courseCodes = items.map((it) => it.course_code).filter(Boolean);
  try {
    let token = await ensureGoogleSignedIn(false);
    gcalStatus.textContent = "Đang tìm và xóa các lịch MyBK trùng trên lịch chính...";
    let res;
    try {
      res = await cleanupPrimaryMyBKEvents({
        accessToken: token,
        courseCodes,
        onProgress: (done, total) => {
          gcalStatus.textContent = `Đang xóa lịch trùng trên lịch chính: ${done}/${total}...`;
        },
      });
    } catch (err) {
      if (String(err.message).includes("HTTP 401")) {
        googleAuth = { accessToken: "", expiresAt: 0, email: "", name: "" };
        token = await ensureGoogleSignedIn(true);
        res = await cleanupPrimaryMyBKEvents({ accessToken: token, courseCodes });
      } else {
        throw err;
      }
    }
    gcalStatus.textContent =
      res.deletedCount > 0
        ? `✅ Đã xóa ${res.deletedCount} chuỗi sự kiện MyBK trùng khỏi lịch chính!`
        : "Không tìm thấy sự kiện MyBK trùng nào trên lịch chính.";
  } catch (err) {
    gcalStatus.textContent = `Lỗi dọn lịch trùng: ${err.message}`;
  }
});

document.getElementById("btnGcalDirectSync").addEventListener("click", async () => {
  const calName = gcalCalendarName.value.trim() || "MyBK_TKB";
  const events = refreshGcalPreview();
  if (events.length === 0) return;

  try {
    let token = await ensureGoogleSignedIn(false);
    const syncOptions = {
      accessToken: token,
      calendarName: calName,
      events,
      replaceExisting: chkGcalReplaceCalendar.checked,
      cleanPrimaryDuplicates: chkGcalReplaceCalendar.checked,
      onProgress: (done, total) => {
        gcalStatus.textContent = `Đang tự động import lên Google Calendar: ${done}/${total}...`;
      },
    };
    let result;
    try {
      result = await syncEventsToGoogleCalendar(syncOptions);
    } catch (err) {
      if (String(err.message).includes("HTTP 401")) {
        googleAuth = { accessToken: "", expiresAt: 0, email: "", name: "" };
        token = await ensureGoogleSignedIn(true);
        result = await syncEventsToGoogleCalendar({ ...syncOptions, accessToken: token });
      } else {
        throw err;
      }
    }
    const who = googleAuth.email ? ` (${googleAuth.email})` : "";
    const cleanNote =
      result.cleanedPrimaryCount > 0
        ? ` (đã tự xóa ${result.cleanedPrimaryCount} lịch cũ trùng trên lịch chính)`
        : "";
    gcalStatus.textContent = `✅ Đã import xong ${result.createdCount} chuỗi sự kiện đầy đủ màu sắc vào lịch "${result.calendarName}"${who}${cleanNote}!`;
  } catch (err) {
    gcalStatus.textContent = `Lỗi đồng bộ: ${err.message}`;
  }
});

document.getElementById("btnGeneratePlans").addEventListener("click", runGeneratePlans);
optAvoidP1.addEventListener("change", runGeneratePlans);
optAvoidSat.addEventListener("change", runGeneratePlans);
optFewestDays.addEventListener("change", runGeneratePlans);
planSelect.addEventListener("change", renderTimetable);
document.getElementById("btnApplyPlan").addEventListener("click", applySelectedPlanToPriority);

speedPreset.addEventListener("change", () => {
  watchSettings.speedPreset = speedPreset.value;
  saveAllState();
});
chkAutoConfirm.addEventListener("change", () => {
  watchSettings.autoConfirm = chkAutoConfirm.checked;
  saveAllState();
});
chkSoundNotify.addEventListener("change", () => {
  watchSettings.soundNotify = chkSoundNotify.checked;
  saveAllState();
});
chkDryRun.addEventListener("change", () => {
  watchSettings.dryRun = chkDryRun.checked;
  saveAllState();
});
chkAutoDropUnlisted.addEventListener("change", () => {
  watchSettings.autoDropUnlisted = chkAutoDropUnlisted.checked;
  saveAllState();
});
tgBotToken.addEventListener("input", () => {
  watchSettings.telegramBotToken = tgBotToken.value.trim();
  saveAllState();
});
tgChatId.addEventListener("input", () => {
  watchSettings.telegramChatId = tgChatId.value.trim();
  saveAllState();
});

document.getElementById("btnTestTelegram").addEventListener("click", async () => {
  const granted = await ext.requestTelegramPermission();
  if (!granted) {
    alert("Bạn chưa cấp quyền kết nối tới api.telegram.org.");
    return;
  }
  const ok = await ext.sendTelegram(
    watchSettings.telegramBotToken,
    watchSettings.telegramChatId,
    "✅ Kết nối Telegram từ Trợ lý ĐKMH MyBK thành công!"
  );
  alert(ok ? "Đã gửi tin nhắn thử thành công!" : "Gửi thất bại, hãy kiểm tra Token & Chat ID.");
});

btnStartWatch.addEventListener("click", startWatching);
btnStopWatch.addEventListener("click", stopWatching);
document.getElementById("btnClearLog").addEventListener("click", () => {
  watchLog.innerHTML = "";
});

async function init() {
  const stored = await ext.storageGet({
    planConfig: null,
    watchSettings: null,
    googleAuth: null,
  });
  if (stored.planConfig && Array.isArray(stored.planConfig.courses)) {
    planConfig = stored.planConfig;
  }
  if (stored.watchSettings) {
    watchSettings = { ...watchSettings, ...stored.watchSettings };
  }
  if (stored.googleAuth) {
    googleAuth = { ...googleAuth, ...stored.googleAuth };
  }

  speedPreset.value = watchSettings.speedPreset || "safe";
  chkAutoConfirm.checked = watchSettings.autoConfirm !== false;
  chkSoundNotify.checked = watchSettings.soundNotify !== false;
  chkDryRun.checked = Boolean(watchSettings.dryRun);
  chkAutoDropUnlisted.checked = Boolean(watchSettings.autoDropUnlisted);
  tgBotToken.value = watchSettings.telegramBotToken || "";
  tgChatId.value = watchSettings.telegramChatId || "";

  updateActiveDotLabel();
  renderCourses();
  runGeneratePlans();
  renderWatchStatusTable();
  await refreshSessionStatus();
}

init();
