/**
 * Auto-registration slot watcher loop for the browser extension.
 * Pure ES module with injectable API and timers for clean unit testing.
 */

import { MyBKError, SessionExpiredError } from "./mybk-api.js";
import { groupsConflict } from "./planner.js";

const PERMANENT_ERROR_KEYWORDS = [
  "tiên quyết",
  "vượt quá",
  "đã đăng ký",
  "không đủ điều kiện",
  "trùng lịch",
  "không được phép",
  "học trước",
];

function isPermanentError(message) {
  const lower = String(message || "").toLowerCase();
  return PERMANENT_ERROR_KEYWORDS.some((kw) => lower.includes(kw));
}

function matchLiveGroup(option, liveGroups) {
  if (option.nlmh_id) {
    const byId = liveGroups.find((g) => g.nlmhId && g.nlmhId === option.nlmh_id);
    if (byId) return byId;
  }
  const target = String(option.group_code || "").trim().toUpperCase();
  if (target) {
    return liveGroups.find(
      (g) => String(g.groupCode || "").trim().toUpperCase() === target
    );
  }
  return null;
}

export class CourseWatcher {
  constructor({
    api,
    courses = [],
    settings = {},
    sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onEvent = () => {},
    onStatusChange = () => {},
  }) {
    this.api = api;
    this.settings = {
      dotDKId: "",
      dotDKHocVienId: "",
      minIntervalSec: 4,
      maxIntervalSec: 8,
      autoConfirm: true,
      dryRun: false,
      autoDropUnlisted: false,
      sessionCheckIntervalMs: 10000,
      ...settings,
    };
    this.sleepFn = sleepFn;
    this.onEvent = onEvent;
    this.onStatusChange = onStatusChange;

    this._stopped = false;
    this.pendingCourses = courses
      .filter((c) => c && c.enabled !== false && Array.isArray(c.options) && c.options.length > 0)
      .map((c) => ({ ...c }));
    this.desiredCourseCodes = new Set(
      courses
        .filter((c) => c && c.enabled !== false && String(c.course_code || "").trim())
        .map((c) => String(c.course_code).trim().toUpperCase())
    );
    this.registeredGroups = [];
    this.completedCourses = [];
    this.droppedCourses = [];
    this.skippedOptions = new Set();

    this.courseStatuses = new Map();
    for (const c of this.pendingCourses) {
      this.courseStatuses.set(c.course_code.toUpperCase(), {
        courseCode: c.course_code.toUpperCase(),
        name: c.name || "",
        status: "pending",
        registeredGroup: "",
        liveSlots: [],
        message: "Đang chờ kiểm tra...",
      });
    }
  }

  stop() {
    this._stopped = true;
  }

  _emitStatus() {
    this.onStatusChange([...this.courseStatuses.values()]);
  }

  _updateCourseStatus(courseCode, patch) {
    const key = courseCode.toUpperCase();
    const prev = this.courseStatuses.get(key) || { courseCode: key };
    this.courseStatuses.set(key, { ...prev, ...patch });
    this._emitStatus();
  }

  _formatCompleteMessage() {
    const parts = [];
    if (this.completedCourses.length > 0) {
      parts.push(`Đã xử lý xong: ${this.completedCourses.join(", ")}`);
    }
    if (this.droppedCourses.length > 0) {
      parts.push(`Đã hủy: ${this.droppedCourses.join(", ")}`);
    }
    return parts.length > 0 ? `Hoàn tất! ${parts.join(" | ")}` : "Hoàn tất!";
  }

  async _dropUnlistedCourses(existing) {
    if (this.desiredCourseCodes.size === 0) {
      this.onEvent({
        type: "WARN",
        message:
          "Danh sách nguyện vọng đang trống — bỏ qua tự động hủy để tránh xóa nhầm toàn bộ môn đã đăng ký.",
      });
      return;
    }

    const unlisted = existing.filter((item) => {
      const code = String(item.courseCode || "").trim().toUpperCase();
      return code && !this.desiredCourseCodes.has(code);
    });

    let anyRealDropSucceeded = false;
    for (const reg of unlisted) {
      if (this._stopped) break;
      const code = String(reg.courseCode || "").trim().toUpperCase();
      const groupSuffix = reg.groupCode ? ` (${reg.groupCode})` : "";

      if (reg.canDrop === false || !reg.ketquaId) {
        this._updateCourseStatus(code, {
          courseCode: code,
          name: reg.name || "",
          status: "drop_failed",
          registeredGroup: reg.groupCode || "",
          liveSlots: [],
          message: "Không có nút hủy trên MyBK (đã khóa hoặc hết hạn hủy).",
        });
        this.onEvent({
          type: "WARN",
          courseCode: code,
          message: `Không thể tự hủy ${code} vì MyBK không cho phép hủy (đã khóa hoặc thiếu ketquaId).`,
        });
        continue;
      }

      if (this.settings.dryRun) {
        if (!this.droppedCourses.includes(code)) this.droppedCourses.push(code);
        this._updateCourseStatus(code, {
          courseCode: code,
          name: reg.name || "",
          status: "dropped",
          registeredGroup: `${reg.groupCode || ""} (Thử)`.trim(),
          liveSlots: [],
          message: `[DRY-RUN] Sẽ hủy đăng ký ${code} (ketquaId=${reg.ketquaId}) vì không có trong danh sách nguyện vọng.`,
        });
        this.onEvent({
          type: "DROPPED",
          courseCode: code,
          ketquaId: reg.ketquaId,
          dryRun: true,
          message: `[DRY-RUN] Sẽ hủy đăng ký ${code}${groupSuffix} vì không có trong danh sách nguyện vọng.`,
        });
        continue;
      }

      if (typeof this.api.xoaKetQuaDangKy !== "function") {
        this.onEvent({
          type: "WARN",
          courseCode: code,
          message: `API chưa hỗ trợ hủy đăng ký cho môn ${code}.`,
        });
        continue;
      }

      const dropRes = await this.api.xoaKetQuaDangKy(reg.ketquaId);
      if (dropRes.ok) {
        anyRealDropSucceeded = true;
        if (!this.droppedCourses.includes(code)) this.droppedCourses.push(code);
        this._updateCourseStatus(code, {
          courseCode: code,
          name: reg.name || "",
          status: "dropped",
          registeredGroup: reg.groupCode || "",
          liveSlots: [],
          message: `Đã hủy đăng ký ${code} (ID=${reg.ketquaId}) vì ngoài danh sách nguyện vọng.`,
        });
        this.onEvent({
          type: "DROPPED",
          courseCode: code,
          ketquaId: reg.ketquaId,
          dryRun: false,
          message: `Đã tự động hủy đăng ký ${code}${groupSuffix} do không có trong danh sách nguyện vọng.`,
        });
      } else {
        this._updateCourseStatus(code, {
          courseCode: code,
          name: reg.name || "",
          status: "drop_failed",
          registeredGroup: reg.groupCode || "",
          liveSlots: [],
          message: `Hủy đăng ký ${code} thất bại: ${dropRes.message}`,
        });
        this.onEvent({
          type: "WARN",
          courseCode: code,
          message: `Hủy đăng ký ${code} thất bại: ${dropRes.message}`,
        });
      }
    }

    if (
      anyRealDropSucceeded &&
      this.settings.autoConfirm &&
      typeof this.api.xacNhanKetQua === "function"
    ) {
      const cRes = await this.api.xacNhanKetQua();
      this.onEvent({
        type: cRes.ok ? "INFO" : "WARN",
        message: cRes.ok
          ? "Đã tự động xác nhận kết quả sau khi hủy môn ngoài nguyện vọng."
          : `Lỗi xác nhận sau khi hủy môn: ${cRes.message}`,
      });
    }
  }

  async _initialize() {
    if (this.settings.dotDKId && this.settings.dotDKHocVienId) {
      const res = await this.api.selectDotDK(
        this.settings.dotDKId,
        this.settings.dotDKHocVienId
      );
      this.onEvent({
        type: res.ok ? "INFO" : "WARN",
        message: res.ok
          ? `Đã chọn đợt ĐK ${this.settings.dotDKId}: ${res.message}`
          : `Không chọn được đợt ĐK ${this.settings.dotDKId}: ${res.message}`,
      });
      if (typeof this.api.getDanhSachMonHocDangKy === "function") {
        await this.api.getDanhSachMonHocDangKy(this.settings.dotDKId);
      }
    }

    const existing = await this.api.getKetQuaDangKy();
    if (!Array.isArray(existing) || existing.length === 0) return;

    if (this.settings.autoDropUnlisted) {
      await this._dropUnlistedCourses(existing);
    }

    const existingMap = new Map(
      existing.map((item) => [item.courseCode.toUpperCase(), item])
    );

    const remaining = [];
    for (const course of this.pendingCourses) {
      const code = course.course_code.toUpperCase();
      if (existingMap.has(code)) {
        const reg = existingMap.get(code);
        this.completedCourses.push(code);
        const rawUpper = String(reg.rawText || "").toUpperCase();
        const matchedOpt = (course.options || []).find(
          (opt) => opt.group_code && rawUpper.includes(opt.group_code.toUpperCase())
        );
        if (matchedOpt) this.registeredGroups.push(matchedOpt);
        this._updateCourseStatus(code, {
          status: "registered",
          registeredGroup: matchedOpt ? matchedOpt.group_code : "(Đã ĐK trước)",
          message: `Đã có sẵn trong kết quả ĐK (ID=${reg.ketquaId})`,
        });
        this.onEvent({
          type: "INFO",
          message: `Môn ${code} đã đăng ký trước đó, tự động bỏ qua.`,
        });
      } else {
        remaining.push(course);
      }
    }
    this.pendingCourses = remaining;
  }

  async _resolveMonHocId(course) {
    if (course.mon_hoc_id) return course.mon_hoc_id;
    const results = await this.api.searchMonHoc(course.course_code);
    if (!Array.isArray(results) || results.length === 0) return "";
    const target = course.course_code.toUpperCase();
    const exact = results.find((r) => r.courseCode.toUpperCase() === target);
    const chosen = exact || (results.length === 1 ? results[0] : null);
    if (chosen) {
      course.mon_hoc_id = chosen.monHocId;
      return chosen.monHocId;
    }
    return "";
  }

  async _waitForSessionRestore() {
    while (!this._stopped) {
      await this.sleepFn(this.settings.sessionCheckIntervalMs);
      if (this._stopped) return false;
      try {
        await this.api.checkSession();
        this.onEvent({
          type: "INFO",
          message: "Đã phát hiện đăng nhập lại thành công! Tiếp tục canh slot...",
        });
        return true;
      } catch (err) {
        if (!(err instanceof SessionExpiredError)) {
          this.onEvent({
            type: "WARN",
            message: `Kiểm tra lại phiên gặp lỗi tạm thời: ${err.message}`,
          });
        }
      }
    }
    return false;
  }

  async _processCourse(course) {
    const code = course.course_code.toUpperCase();
    const monHocId = await this._resolveMonHocId(course);
    let liveGroups = null;

    if (monHocId) {
      liveGroups = await this.api.getNhomLop(monHocId);
      const slotSummary = liveGroups.map((g) => ({
        groupCode: g.groupCode,
        nlmhId: g.nlmhId,
        enrolled: g.enrolled,
        capacity: g.capacity,
        remaining: g.remaining,
      }));
      this._updateCourseStatus(code, {
        liveSlots: slotSummary,
        message: liveGroups.length
          ? `Đã quét ${liveGroups.length} nhóm lớp`
          : "Chưa thấy nhóm lớp nào",
      });
    } else {
      const hasDirectId = (course.options || []).some((o) => Boolean(o.nlmh_id));
      if (!hasDirectId) {
        this._updateCourseStatus(code, {
          message: `Chưa tìm thấy môn ${code} trong đợt ĐK`,
        });
        return false;
      }
    }

    const sortedOpts = (course.options || [])
      .slice()
      .sort((a, b) => Number(a.priority || 1) - Number(b.priority || 1));

    for (const opt of sortedOpts) {
      if (this._stopped) return false;
      const groupCode = String(opt.group_code || "").toUpperCase();
      const skipKey = `${code}:${groupCode}`;
      if (this.skippedOptions.has(skipKey)) continue;

      if (this.registeredGroups.some((reg) => groupsConflict(opt, reg))) {
        continue;
      }

      let targetNlmhId = "";
      if (liveGroups !== null) {
        const live = matchLiveGroup(opt, liveGroups);
        if (!live) continue;
        if (live.remaining !== null && live.remaining <= 0) continue;
        targetNlmhId = opt.nlmh_id || live.nlmhId;
      } else {
        targetNlmhId = opt.nlmh_id || "";
      }

      if (!targetNlmhId) continue;

      if (this.settings.dryRun) {
        this.registeredGroups.push(opt);
        this.completedCourses.push(code);
        this._updateCourseStatus(code, {
          status: "registered",
          registeredGroup: `${opt.group_code} (Thử)`,
          message: `[DRY-RUN] Sẽ đăng ký nhóm ${opt.group_code} (NLMHId=${targetNlmhId})`,
        });
        this.onEvent({
          type: "SUCCESS",
          courseCode: code,
          groupCode: opt.group_code,
          dryRun: true,
          message: `[DRY-RUN] Đủ điều kiện đăng ký ${code} (${opt.group_code})`,
        });
        return true;
      }

      const res = await this.api.dangKy(targetNlmhId);
      if (res.ok) {
        for (const extraId of opt.extra_nlmh_ids || []) {
          const extraRes = await this.api.dangKy(extraId);
          if (!extraRes.ok) {
            this.onEvent({
              type: "WARN",
              message: `Nhóm kèm ${extraId} (${code}): ${extraRes.message}`,
            });
          }
        }

        this.registeredGroups.push(opt);
        this.completedCourses.push(code);

        let confirmMsg = "";
        if (this.settings.autoConfirm) {
          const cRes = await this.api.xacNhanKetQua();
          confirmMsg = cRes.ok
            ? ` | Đã xác nhận`
            : ` | Lỗi xác nhận: ${cRes.message}`;
        }

        const fullMsg = `Đăng ký thành công ${code} (${opt.group_code})${confirmMsg}`;
        this._updateCourseStatus(code, {
          status: "registered",
          registeredGroup: opt.group_code,
          message: fullMsg,
        });
        this.onEvent({
          type: "SUCCESS",
          courseCode: code,
          groupCode: opt.group_code,
          dryRun: false,
          message: fullMsg,
        });
        return true;
      }

      if (isPermanentError(res.message)) {
        this.skippedOptions.add(skipKey);
        this.onEvent({
          type: "WARN",
          message: `Bỏ qua ${code} (${opt.group_code}): ${res.message}`,
        });
      } else {
        this.onEvent({
          type: "INFO",
          message: `Thử ${code} (${opt.group_code}) chưa thành công: ${res.message}`,
        });
      }
    }

    const allSkipped = sortedOpts.every((opt) =>
      this.skippedOptions.has(`${code}:${String(opt.group_code || "").toUpperCase()}`)
    );
    if (allSkipped && sortedOpts.length > 0) {
      this._updateCourseStatus(code, {
        status: "skipped",
        message: "Tất cả nhóm đều lỗi quy chế, đã bỏ qua.",
      });
    }
    return false;
  }

  async start({ maxCycles = null } = {}) {
    this._stopped = false;
    this._emitStatus();

    const canDropOnly =
      this.settings.autoDropUnlisted && this.desiredCourseCodes.size > 0;
    if (this.pendingCourses.length === 0 && !canDropOnly) {
      this.onEvent({
        type: "WARN",
        message: "Chưa có môn học nào được bật để canh slot.",
      });
      return [];
    }

    let initialized = false;
    let backoffMs = 5000;
    let cycle = 0;

    while (!this._stopped && (!initialized || this.pendingCourses.length > 0)) {
      if (maxCycles !== null && cycle >= maxCycles) break;
      cycle += 1;

      try {
        if (!initialized) {
          await this._initialize();
          initialized = true;
          if (this.pendingCourses.length === 0) {
            this.onEvent({
              type: "COMPLETE",
              message: this._formatCompleteMessage(),
            });
            break;
          }
        }

        for (const course of [...this.pendingCourses]) {
          if (this._stopped) break;
          const done = await this._processCourse(course);
          if (done) {
            this.pendingCourses = this.pendingCourses.filter((c) => c !== course);
          }
        }

        backoffMs = 5000;

        if (this.pendingCourses.length === 0) {
          this.onEvent({
            type: "COMPLETE",
            message: this._formatCompleteMessage(),
          });
          break;
        }

        if (this._stopped || (maxCycles !== null && cycle >= maxCycles)) break;

        const minMs = Math.max(0, Number(this.settings.minIntervalSec) * 1000);
        const maxMs = Math.max(minMs, Number(this.settings.maxIntervalSec) * 1000);
        const delay = minMs + Math.random() * (maxMs - minMs);
        await this.sleepFn(delay);
      } catch (err) {
        if (err instanceof SessionExpiredError) {
          this.onEvent({
            type: "SESSION_EXPIRED",
            message: `${err.message} Hãy đăng nhập lại trên tab MyBK, tool sẽ tự tiếp tục.`,
          });
          const restored = await this._waitForSessionRestore();
          if (!restored) break;
          initialized = false;
          backoffMs = 5000;
        } else if (err instanceof MyBKError || err?.name === "AbortError" || err instanceof TypeError) {
          this.onEvent({
            type: "WARN",
            message: `Lỗi kết nối tạm thời (${err.message}). Thử lại sau ${Math.round(
              backoffMs / 1000
            )}s...`,
          });
          if (maxCycles !== null && cycle >= maxCycles) break;
          await this.sleepFn(backoffMs);
          backoffMs = Math.min(30000, backoffMs * 2);
        } else {
          throw err;
        }
      }
    }

    return [...this.completedCourses];
  }
}
