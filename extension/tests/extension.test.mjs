import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ext } from "../src/lib/browser-api.js";
import {
  GOOGLE_CALENDAR_COLORS,
  assignDistinctCourseColors,
  buildCalendarEvents,
  cleanupPrimaryMyBKEvents,
  extractAuthFromRedirect,
  fetchGoogleUserInfo,
  generateIcsContent,
  periodToTime,
  syncEventsToGoogleCalendar,
} from "../src/lib/google-calendar.js";
import {
  MyBKApiClient,
  MyBKError,
  SessionExpiredError,
  extractActiveDotId,
  parseDotDkHtml,
  parseKetQuaHtml,
  parseNhomLopHtml,
  parseSearchCoursesHtml,
  parseSemestersHtml,
} from "../src/lib/mybk-api.js";
import {
  createDefaultSamplePlan,
  formatWeeks,
  generateValidSchedules,
  groupsConflict,
  sessionsConflict,
} from "../src/lib/planner.js";
import { CourseWatcher } from "../src/lib/watcher.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = path.resolve(__dirname, "..");

test("planner: period overlap, disjoint weeks, LT+BT, and filters", () => {
  assert.equal(
    sessionsConflict(
      { day: 2, start_period: 2, end_period: 4 },
      { day: 2, start_period: 5, end_period: 6 }
    ),
    false
  );
  assert.equal(
    sessionsConflict(
      { day: 2, start_period: 2, end_period: 4 },
      { day: 2, start_period: 4, end_period: 6 }
    ),
    true
  );
  assert.equal(
    sessionsConflict(
      { day: 5, start_period: 7, end_period: 8, weeks: [2, 4, 6] },
      { day: 5, start_period: 7, end_period: 8, weeks: [1, 3, 5] }
    ),
    false
  );

  const sample = createDefaultSamplePlan();
  const plans = generateValidSchedules(sample.courses);
  assert.ok(plans.length >= 4);
  assert.equal(plans[0].score, 3);

  const fewDaysPlans = generateValidSchedules(sample.courses, {
    preferFewestDays: true,
  });
  assert.equal(fewDaysPlans[0].days_count, 3);

  const coursesWithP1AndSat = [
    {
      course_code: "CO2003",
      name: "DSA",
      enabled: true,
      options: [
        {
          group_code: "L01",
          priority: 1,
          sessions: [{ day: 2, start_period: 1, end_period: 3 }],
        },
        {
          group_code: "L02",
          priority: 2,
          sessions: [{ day: 7, start_period: 2, end_period: 4 }],
        },
        {
          group_code: "L03",
          priority: 3,
          sessions: [{ day: 3, start_period: 2, end_period: 4 }],
        },
      ],
    },
  ];
  const filtered = generateValidSchedules(coursesWithP1AndSat, {
    avoidPeriod1: true,
    avoidSaturday: true,
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].selections[0].group_code, "L03");
  assert.equal(
    groupsConflict(coursesWithP1AndSat[0].options[0], coursesWithP1AndSat[0].options[2]),
    false
  );
});

test("mybk-api: HTML parsers extract semesters, dotDK, courses, groups, ketQua", () => {
  const formHtml = `
    <input type="hidden" id="hdDotDKId" value="555" />
    <select id="cboHocKy" onchange="getDanhSachDotDK(this.value)">
      <option value="20261" selected="selected">HK1 2026-2027</option>
      <option value="20262">HK2 2026-2027</option>
    </select>
  `;
  assert.equal(extractActiveDotId(formHtml), "555");
  const sems = parseSemestersHtml(formHtml);
  assert.equal(sems.length, 2);
  assert.equal(sems[0].hocKyId, "20261");
  assert.equal(sems[0].selected, true);

  const dotHtml = `
    <table id="tblDotDK">
      <tr onclick="getLichDangKyByDotDKId(this, 1001, 2002, false, '')">
        <td>Đợt 1 HK261</td>
      </tr>
      <tr onclick="getLichDangKyByDotDKId(this, 1003, 2004, true, 'Chưa tới lịch')">
        <td>Đợt 2 HK261</td>
      </tr>
    </table>
  `;
  const dots = parseDotDkHtml(dotHtml);
  assert.equal(dots.length, 2);
  assert.equal(dots[0].dotDKId, "2002");
  assert.equal(dots[0].khongDangKyYN, false);
  assert.equal(dots[1].khongDangKyYN, true);
  assert.equal(dots[1].lyDo, "Chưa tới lịch");

  const searchHtml = `
    <table id="tblMonHocMoLop">
      <tr onclick="getThongTinNhomLopMonHoc(this, 888999)">
        <td>CO2003</td>
        <td>Cấu trúc dữ liệu</td>
      </tr>
    </table>
  `;
  const found = parseSearchCoursesHtml(searchHtml);
  assert.equal(found.length, 1);
  assert.equal(found[0].monHocId, "888999");
  assert.equal(found[0].courseCode, "CO2003");

  const nhomHtml = `
    <table id="tkbLT888999">
      <tr>
        <td>L01</td>
        <td>Thứ 2 Tiết 2-4 H6-201</td>
        <td>45/50</td>
        <td><input type="button" groupkem="kem9001" onclick="dangKyNhomLopMonHoc(this, 9001, 888999)"></td>
      </tr>
      <tr>
        <td>L02</td>
        <td>50/50</td>
        <td>Hết chỗ</td>
      </tr>
    </table>
  `;
  const groups = parseNhomLopHtml(nhomHtml);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].nlmhId, "9001");
  assert.equal(groups[0].groupCode, "L01");
  assert.equal(groups[0].remaining, 5);
  assert.equal(groups[0].groupkem, "kem9001");
  assert.equal(groups[0].inferredSessions[0].day, 2);
  assert.equal(groups[0].inferredSessions[0].start_period, 2);
  assert.equal(groups[0].inferredSessions[0].end_period, 4);
  assert.equal(groups[1].groupCode, "L02");
  assert.equal(groups[1].remaining, 0);

  const kqHtml = `
    <table>
      <tr>
        <td>CO2003 - L01</td>
        <td><a onclick="xoaKetQuaDangKy(777888, 'CO2003')">Hủy</a></td>
      </tr>
    </table>
  `;
  const regs = parseKetQuaHtml(kqHtml);
  assert.equal(regs.length, 1);
  assert.equal(regs[0].ketquaId, "777888");
  assert.equal(regs[0].courseCode, "CO2003");
});

test("mybk-api: real MyBK table semesters, active dotDK, and panel-default registered courses", async () => {
  const realFormHtml = `
    <table>
      <tr style="cursor:pointer" onclick="ketQuaDangKyView(695, getDanhSachDotDK);">
        <td>1</td>
        <td style="color:blue">HK261_AVNV5</td>
        <td>Đăng ký Thi Anh văn nói viết (đợt 5)</td>
        <td>27/11/2026 10:00</td>
        <td>25/12/2026 08:00</td>
      </tr>
      <tr style="cursor:pointer" onclick="ketQuaDangKyView(710, getDanhSachDotDK);">
        <td>2</td>
        <td style="color:blue">HK262_D2</td>
        <td>Đăng ký bổ sung - Hiệu chỉnh môn học HK2/2026-2027 đợt 2</td>
        <td>08/12/2026 14:00</td>
        <td>16/12/2026 07:00</td>
      </tr>
    </table>
  `;
  const realSems = parseSemestersHtml(realFormHtml);
  assert.equal(realSems.length, 2);
  assert.equal(realSems[0].hocKyId, "695");
  assert.equal(realSems[1].hocKyId, "710");
  assert.equal(realSems[1].code, "HK262_D2");
  assert.equal(realSems[1].selected, true);

  const realDotHtml = `
    <table class="table table-hover" id="tblDotDK">
      <tr class="pointer active" id="dotDKId791" onclick="getLichDangKyByDotDKId(this, 791, 791, false, ' ');">
        <td><i class="fa fa-long-arrow-right"></i></td>
        <td>HK262_D2 - Đăng ký bổ sung</td>
      </tr>
    </table>
  `;
  const realDots = parseDotDkHtml(realDotHtml);
  assert.equal(realDots.length, 1);
  assert.equal(realDots[0].dotDKId, "791");
  assert.equal(realDots[0].dotDKHocVienId, "791");
  assert.equal(realDots[0].khongDangKyYN, false);

  const realKetQuaPanelHtml = `
    <div id="divKetQuaDangKyResponse">
      <div class="panel panel-default">
        <div class="panel-heading">
          <h4 class="panel-title">
            <div class="row">
              <div class="col-md-1">1</div>
              <div class="col-md-8">
                <a href="javascript:hieuChinhKetQuaDangKyForm(27296372)"> SP1033 - K/tế Chính Trị Mac-lênin </a>
              </div>
              <div class="col-md-1">2.0</div>
              <div class="col-md-1"><label onclick="xoaKetQuaDangKy(27296372, 'SP1033');">Xóa</label></div>
            </div>
          </h4>
        </div>
        <div class="panel-body panel-collapse collapse-in">
          <table width="100%">
            <tbody>
              <tr>
                <th>Nhóm</th>
                <th>Thứ</th>
                <th>Tiết</th>
                <th>Phòng</th>
                <th>Tuần</th>
              </tr>
              <tr>
                <td>L01</td>
                <td>3</td>
                <td>-234------------</td>
                <td>H6-201</td>
                <td>1-15</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
  const parsedPanels = parseKetQuaHtml(realKetQuaPanelHtml);
  assert.equal(parsedPanels.length, 1);
  assert.equal(parsedPanels[0].ketquaId, "27296372");
  assert.equal(parsedPanels[0].courseCode, "SP1033");
  assert.equal(parsedPanels[0].name, "K/tế Chính Trị Mac-lênin");
  assert.equal(parsedPanels[0].groupCode, "L01");
  assert.equal(parsedPanels[0].sessions.length, 1);
  assert.equal(parsedPanels[0].sessions[0].day, 3);
  assert.equal(parsedPanels[0].sessions[0].start_period, 2);
  assert.equal(parsedPanels[0].sessions[0].end_period, 4);
  assert.equal(parsedPanels[0].sessions[0].room, "H6-201");
  assert.equal(parsedPanels[0].sessions[0].weeks.length, 15);

  const client = new MyBKApiClient({
    fetchFn: async (url) => {
      if (url.endsWith("ketQuaDangKyView.action")) {
        return { type: "basic", status: 200, ok: true, text: async () => realKetQuaPanelHtml };
      }
      return { type: "basic", status: 200, ok: true, text: async () => "<table></table>" };
    },
  });
  const viewRes = await client.ketQuaDangKyView("710");
  assert.equal(viewRes.registeredCourses.length, 1);
  assert.equal(viewRes.registeredCourses[0].courseCode, "SP1033");
});

test("mybk-api: nested schedule table, NFD Unicode, spaced Tiet slots, and 30-char weeks mask", () => {
  const nfdGroupHeader = "Nho\u0301m l\u01a1\u0301p";
  const nfdThu6 = "Th\u01b0\u0301 6 ";
  const nfdThu3 = "Th\u01b0\u0301 3 ";
  const nfdThu4 = "Th\u01b0\u0301 4 ";

  const nestedHtml = `
    <div id="divKetQuaDangKyResponse">
      <div class="panel panel-default">
        <div class="panel-heading">
          <h4 class="panel-title">
            <div class="row">
              <div class="col-md-1">1</div>
              <div class="col-md-8"><a href="javascript:hieuChinhKetQuaDangKyForm(27395677)"> SA0004 - Sinh hoạt sinh viên định kỳ </a></div>
              <div class="col-md-1">0.0</div>
              <div class="col-md-1"><label onclick="xoaKetQuaDangKy(27395677, 'SA0004');">Xóa</label></div>
            </div>
          </h4>
        </div>
        <div class="panel-body panel-collapse collapse-in">
          <table width="100%">
            <tbody>
              <tr>
                <th class="header_item_list">${nfdGroupHeader}</th>
                <th class="header_item_list">DK/ Sĩ số</th>
              </tr>
              <tr>
                <td class="item_list">A02</td>
                <td class="item_list">760/800</td>
              </tr>
              <tr>
                <td></td>
                <td colspan="9">
                  <table width="100%" class="table">
                    <tbody>
                      <tr>
                        <th><em>Thứ</em></th>
                        <th><em>Tiết</em></th>
                        <th><em>Phòng</em></th>
                        <th><em>CS</em></th>
                        <th><em>BT/TN</em></th>
                        <th><em>Tuần học</em></th>
                      </tr>
                      <tr>
                        <td class="item_list">${nfdThu6}</td>
                        <td class="item_list">
                          - - - - - 6 7 - - - - - - - - -
                        </td>
                        <td class="item_list">A5-HTA5</td>
                        <td class="item_list">1</td>
                        <td class="item_list"></td>
                        <td class="item_list">----------------7-------------</td>
                      </tr>
                    </tbody>
                  </table>
                </td>
                <td></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel panel-default">
        <div class="panel-heading">
          <h4 class="panel-title">
            <div class="row">
              <div class="col-md-1">2</div>
              <div class="col-md-8"><a href="javascript:hieuChinhKetQuaDangKyForm(27388893)"> LA2025 - Tiếng Nhật - Kiến thức ngôn ngữ 4 </a></div>
              <div class="col-md-1">0.0</div>
              <div class="col-md-1"><label onclick="xoaKetQuaDangKy(27388893, 'LA2025');">Xóa</label></div>
            </div>
          </h4>
        </div>
        <div class="panel-body panel-collapse collapse-in">
          <table width="100%">
            <tbody>
              <tr>
                <th>${nfdGroupHeader}</th>
                <th>DK/ Sĩ số</th>
              </tr>
              <tr>
                <td>A02</td>
                <td>17/25</td>
              </tr>
              <tr>
                <td></td>
                <td colspan="9">
                  <table width="100%" class="table">
                    <tbody>
                      <tr>
                        <th><em>Thứ</em></th>
                        <th><em>Tiết</em></th>
                        <th><em>Phòng</em></th>
                        <th><em>CS</em></th>
                        <th><em>BT/TN</em></th>
                        <th><em>Tuần học</em></th>
                      </tr>
                      <tr>
                        <td>${nfdThu3}</td>
                        <td>- 2 3 - - - - - - - - - - - - -</td>
                        <td>B10-205</td>
                        <td>1</td>
                        <td></td>
                        <td>123--6789-12345678------------</td>
                      </tr>
                      <tr>
                        <td>${nfdThu4}</td>
                        <td>- 2 3 4 - - - - - - - - - - - -</td>
                        <td>B10-205</td>
                        <td>1</td>
                        <td></td>
                        <td>123--6789-12345678------------</td>
                      </tr>
                    </tbody>
                  </table>
                </td>
                <td></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel panel-default">
        <div class="panel-heading">
          <h4 class="panel-title">
            <div class="row">
              <div class="col-md-1">3</div>
              <div class="col-md-8"><a href="javascript:hieuChinhKetQuaDangKyForm(27296371)"> MT2013 - Xác suất và thống kê </a></div>
              <div class="col-md-1">4.0</div>
              <div class="col-md-1"><label onclick="xoaKetQuaDangKy(27296371, 'MT2013');">Xóa</label></div>
            </div>
          </h4>
        </div>
        <div class="panel-body panel-collapse collapse-in">
          <table width="100%">
            <tbody>
              <tr>
                <th>${nfdGroupHeader}</th>
                <th>DK/ Sĩ số</th>
              </tr>
              <tr>
                <td>A01</td>
                <td>101/130</td>
              </tr>
              <tr>
                <td></td>
                <td colspan="9">
                  <table width="100%" class="table">
                    <tbody>
                      <tr>
                        <th><em>Thứ</em></th>
                        <th><em>Tiết</em></th>
                        <th><em>Phòng</em></th>
                        <th><em>CS</em></th>
                        <th><em>BT/TN</em></th>
                        <th><em>Tuần học</em></th>
                      </tr>
                      <tr>
                        <td>${nfdThu4}</td>
                        <td>- - - - - - - 8 9 10 - - - - - -</td>
                        <td>B6-GDB6</td>
                        <td>1</td>
                        <td></td>
                        <td>123--6789-12345678------------</td>
                      </tr>
                    </tbody>
                  </table>
                </td>
                <td></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const parsed = parseKetQuaHtml(nestedHtml);
  assert.equal(parsed.length, 3);

  assert.equal(parsed[0].courseCode, "SA0004");
  assert.equal(parsed[0].credits, 0);
  assert.equal(parsed[0].groupCode, "A02");
  assert.equal(parsed[0].sessions.length, 1);
  assert.equal(parsed[0].sessions[0].day, 6);
  assert.equal(parsed[0].sessions[0].start_period, 6);
  assert.equal(parsed[0].sessions[0].end_period, 7);
  assert.equal(parsed[0].sessions[0].room, "A5-HTA5");
  assert.deepEqual(parsed[0].sessions[0].weeks, [17]);
  assert.equal(formatWeeks(parsed[0].sessions[0].weeks), "17");

  assert.equal(parsed[1].courseCode, "LA2025");
  assert.equal(parsed[1].credits, 0);
  assert.equal(parsed[1].groupCode, "A02");
  assert.equal(parsed[1].sessions.length, 2);
  assert.equal(parsed[1].sessions[0].day, 3);
  assert.equal(parsed[1].sessions[0].start_period, 2);
  assert.equal(parsed[1].sessions[0].end_period, 3);
  assert.equal(parsed[1].sessions[0].room, "B10-205");
  assert.equal(formatWeeks(parsed[1].sessions[0].weeks), "1-3,6-9,11-18");
  assert.equal(parsed[1].sessions[1].day, 4);
  assert.equal(parsed[1].sessions[1].start_period, 2);
  assert.equal(parsed[1].sessions[1].end_period, 4);

  assert.equal(parsed[2].courseCode, "MT2013");
  assert.equal(parsed[2].credits, 4);
  assert.equal(parsed[2].groupCode, "A01");
  assert.equal(parsed[2].sessions.length, 1);
  assert.equal(parsed[2].sessions[0].day, 4);
  assert.equal(parsed[2].sessions[0].start_period, 8);
  assert.equal(parsed[2].sessions[0].end_period, 10);
  assert.equal(parsed[2].sessions[0].room, "B6-GDB6");
});

test("mybk-api: client handles JSON responses and CAS session expiration", async () => {
  const clientOk = new MyBKApiClient({
    fetchFn: async (_url, opts) => {
      assert.equal(opts.credentials, "include");
      assert.equal(opts.redirect, "manual");
      return {
        type: "basic",
        status: 200,
        ok: true,
        text: async () => JSON.stringify({ code: "SUCCESS", msg: "OK" }),
      };
    },
  });
  const okRes = await clientOk.dangKy("9001");
  assert.equal(okRes.ok, true);

  const clientErr = new MyBKApiClient({
    fetchFn: async () => ({
      type: "basic",
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ code: "ERROR", msg: "Hết chỗ" }),
    }),
  });
  const errRes = await clientErr.dangKy("9001");
  assert.equal(errRes.ok, false);
  assert.equal(errRes.message, "Hết chỗ");

  const clientOpaque = new MyBKApiClient({
    fetchFn: async () => ({
      type: "opaqueredirect",
      status: 0,
      ok: false,
      text: async () => "",
    }),
  });
  await assert.rejects(() => clientOpaque.checkSession(), SessionExpiredError);

  const clientCasHtml = new MyBKApiClient({
    fetchFn: async () => ({
      type: "basic",
      status: 200,
      ok: true,
      text: async () => '<html><body><form id="fm1" action="https://sso.hcmut.edu.vn/cas/login"></form></body></html>',
    }),
  });
  await assert.rejects(() => clientCasHtml.searchMonHoc("CO2003"), SessionExpiredError);
});

function createFakeWatcherApi() {
  return {
    cycle: 0,
    dangKyCalls: [],
    confirmCalls: 0,
    selectedDots: [],
    sessionExpired: false,
    failNetworkOnce: false,
    ruleError: false,
    async selectDotDK(dotId, hvId) {
      this.selectedDots.push([dotId, hvId]);
      return { ok: true, code: "HTML", message: "OK", raw: "" };
    },
    async getKetQuaDangKy() {
      return [];
    },
    async searchMonHoc(msmh) {
      if (msmh === "CO2003") return [{ monHocId: "101", courseCode: "CO2003", name: "DSA" }];
      if (msmh === "CO2011") return [{ monHocId: "102", courseCode: "CO2011", name: "Math" }];
      return [];
    },
    async getNhomLop(monHocId) {
      if (this.sessionExpired) throw new SessionExpiredError("Expired");
      if (this.failNetworkOnce) {
        this.failNetworkOnce = false;
        throw new MyBKError("HTTP 502", 502);
      }
      if (monHocId === "101") {
        return [{ nlmhId: "9001", monHocId: "101", groupCode: "L01", enrolled: 49, capacity: 50, remaining: 1 }];
      }
      if (monHocId === "102") {
        this.cycle += 1;
        const rem = this.cycle === 1 ? 0 : 1;
        return [
          { nlmhId: "9101", monHocId: "102", groupCode: "L01", enrolled: 40, capacity: 50, remaining: 10 },
          { nlmhId: "9102", monHocId: "102", groupCode: "L02", enrolled: 50 - rem, capacity: 50, remaining: rem },
        ];
      }
      return [];
    },
    async dangKy(nlmhId) {
      this.dangKyCalls.push(nlmhId);
      if (this.ruleError) {
        return { ok: false, code: "ERROR", message: "Thiếu môn tiên quyết", raw: "{}" };
      }
      return { ok: true, code: "SUCCESS", message: "Đã ĐK", raw: "{}" };
    },
    async xacNhanKetQua() {
      this.confirmCalls += 1;
      return { ok: true, code: "SUCCESS", message: "Đã xác nhận", raw: "{}" };
    },
    async checkSession() {
      if (this.sessionExpired) throw new SessionExpiredError("Still expired");
      return true;
    },
  };
}

function sampleWatcherCourses() {
  return [
    {
      course_code: "CO2003",
      name: "DSA",
      enabled: true,
      options: [
        {
          group_code: "L01",
          priority: 1,
          sessions: [{ day: 2, start_period: 2, end_period: 4 }],
        },
      ],
    },
    {
      course_code: "CO2011",
      name: "Math",
      enabled: true,
      options: [
        {
          group_code: "L01",
          priority: 1,
          sessions: [{ day: 2, start_period: 3, end_period: 5 }],
        },
        {
          group_code: "L02",
          priority: 2,
          sessions: [{ day: 4, start_period: 2, end_period: 4 }],
        },
      ],
    },
  ];
}

test("watcher: multi-cycle conflict skipping, dryRun, permanent errors, session recovery, stop", async () => {
  const api1 = createFakeWatcherApi();
  const w1 = new CourseWatcher({
    api: api1,
    courses: sampleWatcherCourses(),
    settings: { dotDKId: "10", dotDKHocVienId: "20", minIntervalSec: 0, maxIntervalSec: 0, autoConfirm: true },
    sleepFn: async () => {},
  });
  const done1 = await w1.start();
  assert.deepEqual(done1, ["CO2003", "CO2011"]);
  assert.deepEqual(api1.selectedDots, [["10", "20"]]);
  assert.deepEqual(api1.dangKyCalls, ["9001", "9102"]);
  assert.equal(api1.confirmCalls, 2);

  // Dry-run never calls dangKy
  const apiDry = createFakeWatcherApi();
  const wDry = new CourseWatcher({
    api: apiDry,
    courses: sampleWatcherCourses(),
    settings: { minIntervalSec: 0, maxIntervalSec: 0, dryRun: true },
    sleepFn: async () => {},
  });
  const doneDry = await wDry.start({ maxCycles: 2 });
  assert.deepEqual(doneDry, ["CO2003", "CO2011"]);
  assert.deepEqual(apiDry.dangKyCalls, []);

  // Permanent rule error skipped after 1 attempt
  const apiRule = createFakeWatcherApi();
  apiRule.ruleError = true;
  const wRule = new CourseWatcher({
    api: apiRule,
    courses: [sampleWatcherCourses()[0]],
    settings: { minIntervalSec: 0, maxIntervalSec: 0 },
    sleepFn: async () => {},
  });
  const doneRule = await wRule.start({ maxCycles: 3 });
  assert.deepEqual(doneRule, []);
  assert.deepEqual(apiRule.dangKyCalls, ["9001"]);

  // SessionExpiredError auto-recovery + 5xx backoff
  const apiRecover = createFakeWatcherApi();
  apiRecover.sessionExpired = true;
  apiRecover.failNetworkOnce = true;
  const sleeps = [];
  const wRecover = new CourseWatcher({
    api: apiRecover,
    courses: [sampleWatcherCourses()[0]],
    settings: { minIntervalSec: 0, maxIntervalSec: 0, sessionCheckIntervalMs: 1 },
    sleepFn: async (ms) => {
      sleeps.push(ms);
      apiRecover.sessionExpired = false;
    },
  });
  const doneRecover = await wRecover.start({ maxCycles: 5 });
  assert.deepEqual(doneRecover, ["CO2003"]);
  assert.deepEqual(sleeps, [1, 5000]);

  // stop() halts cleanly
  const apiStop = createFakeWatcherApi();
  const wStop = new CourseWatcher({
    api: apiStop,
    courses: [sampleWatcherCourses()[1]],
    settings: { minIntervalSec: 0, maxIntervalSec: 0 },
    sleepFn: async () => {
      wStop.stop();
    },
  });
  // Force L01 conflict skipped? No, L01 is open so change priority to L02 only (full on cycle 1)
  wStop.pendingCourses[0].options = [wStop.pendingCourses[0].options[1]];
  const doneStop = await wStop.start();
  assert.deepEqual(doneStop, []);
});

test("build artifacts & MV3 CSP compliance", () => {
  const chromeManifestPath = path.join(EXT_ROOT, "dist", "chrome", "manifest.json");
  const firefoxManifestPath = path.join(EXT_ROOT, "dist", "firefox", "manifest.json");
  const chromeZip = path.join(EXT_ROOT, "dist", "mybk-dkmh-chrome.zip");
  const firefoxXpi = path.join(EXT_ROOT, "dist", "mybk-dkmh-firefox.xpi");

  assert.ok(fs.existsSync(chromeManifestPath), "Chrome manifest exists");
  assert.ok(fs.existsSync(firefoxManifestPath), "Firefox manifest exists");
  assert.ok(fs.statSync(chromeZip).size > 1000, "Chrome zip packaged");
  assert.ok(fs.statSync(firefoxXpi).size > 1000, "Firefox xpi packaged");

  const chromeManifest = JSON.parse(fs.readFileSync(chromeManifestPath, "utf8"));
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(chromeManifest.background.service_worker, "background.js");
  assert.equal(chromeManifest.background.scripts, undefined);

  const firefoxManifest = JSON.parse(fs.readFileSync(firefoxManifestPath, "utf8"));
  assert.equal(firefoxManifest.manifest_version, 3);
  assert.deepEqual(firefoxManifest.background.scripts, ["background.js"]);
  assert.ok(firefoxManifest.browser_specific_settings?.gecko?.id);

  // Verify PNG magic header on generated icons
  for (const size of [16, 48, 128]) {
    const iconBytes = fs.readFileSync(
      path.join(EXT_ROOT, "dist", "chrome", "icons", `icon${size}.png`)
    );
    assert.deepEqual([...iconBytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  }

  // Strict MV3 CSP check: no inline scripts or inline on*= event handlers in HTML pages
  for (const htmlName of ["app.html", "popup.html"]) {
    const html = fs.readFileSync(path.join(EXT_ROOT, "src", htmlName), "utf8");
    assert.equal(/\son[a-z]+\s*=/i.test(html), false, `${htmlName} has no inline on*= handlers`);
    const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert.ok(scriptTags.length >= 1);
    for (const m of scriptTags) {
      assert.ok(/\bsrc=/i.test(m[1]), `${htmlName} <script> uses external src`);
      assert.equal(m[2].trim(), "", `${htmlName} <script> has empty body`);
    }
  }
});

test("browser-api: Firefox Promise-only namespace never receives trailing callbacks", async () => {
  const prevBrowser = globalThis.browser;
  const calls = [];
  const rejectCallbacks = (name, args, result) => {
    calls.push([name, args.length]);
    for (const arg of args) {
      if (typeof arg === "function") {
        throw new TypeError(`${name} received unexpected trailing callback`);
      }
    }
    return Promise.resolve(result);
  };

  let openTabs = [];
  globalThis.browser = {
    runtime: {
      getURL: (p) => `moz-extension://uuid-123/${p}`,
      sendMessage: (...args) => rejectCallbacks("runtime.sendMessage", args, { ok: true }),
    },
    permissions: {
      contains: (...args) => rejectCallbacks("permissions.contains", args, true),
    },
    storage: {
      local: {
        get: (...args) => rejectCallbacks("storage.local.get", args, { planConfig: null }),
      },
    },
    tabs: {
      query: (...args) => rejectCallbacks("tabs.query", args, openTabs),
      create: (...args) => {
        const res = rejectCallbacks("tabs.create", args, { id: 99, url: args[0].url });
        openTabs = [{ id: 99, windowId: 1, url: args[0].url }];
        return res;
      },
      update: (...args) => rejectCallbacks("tabs.update", args, { id: args[0] }),
    },
    windows: {
      update: (...args) => rejectCallbacks("windows.update", args, {}),
    },
  };

  try {
    assert.equal(await ext.hasHostPermission(), true);
    await ext.storageGet({ planConfig: null });

    // First call creates app.html tab directly via tabs.create
    await ext.openDashboard();
    assert.ok(calls.some(([name]) => name === "tabs.create"));

    // Second call finds existing tab and focuses it via tabs.update
    await ext.openDashboard();
    assert.ok(calls.some(([name]) => name === "tabs.update"));

    await ext.setBadge("RUN", "#0284c7");
  } finally {
    if (prevBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = prevBrowser;
  }
});

test("google-calendar: period times, multi-range RRULE, exact description, ICS, and API sync", async () => {
  const t = periodToTime(2, 3);
  assert.deepEqual(t, { startHour: 7, startMin: 0, endHour: 8, endMin: 50 });

  const items = [
    {
      course_code: "LA2025",
      course_name: "Tiếng Nhật - Kiến thức ngôn ngữ 4",
      credits: 0,
      tuition_credits: 0,
      group_code: "A02",
      sessions: [
        {
          day: 3,
          start_period: 2,
          end_period: 3,
          room: "B10-205",
          weeks: [1, 2, 3, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18],
        },
      ],
    },
    {
      course_code: "SA0004",
      course_name: "Sinh hoạt sinh viên định kỳ",
      credits: 0,
      tuition_credits: 0,
      group_code: "A02",
      sessions: [
        {
          day: 6,
          start_period: 6,
          end_period: 7,
          room: "A5-HTA5",
          weeks: [17],
        },
      ],
    },
  ];

  // Week 1 Monday = 2026-08-31 (Monday)
  const events = buildCalendarEvents(items, {
    semesterWeek1Monday: "2026-08-31",
    calendarName: "SV262",
  });
  // LA2025 splits into 3 contiguous week ranges (1-3, 6-9, 11-18) + SA0004 (17) = 4 events
  assert.equal(events.length, 4);

  assert.equal(events[0].summary, "Tiếng Nhật - Kiến thức ngôn ngữ 4");
  assert.equal(events[0].location, "B10-205");
  assert.equal(
    events[0].description,
    "mã môn học: LA2025\ntín chỉ: 0\ntín chỉ học phí: 0\nnhóm tổ: A02"
  );
  // Day 3 (Tuesday) of week 1 starting Monday 2026-08-31 = 2026-09-01, 07:00-08:50
  assert.equal(events[0].startDateTime, "2026-09-01T07:00:00+07:00");
  assert.equal(events[0].endDateTime, "2026-09-01T08:50:00+07:00");
  // Week 3 Tuesday = 2026-09-15
  assert.equal(events[0].rrule, "RRULE:FREQ=WEEKLY;UNTIL=20260915T165959Z");

  // Single week 17 -> no RRULE
  assert.equal(events[3].rrule, null);
  assert.equal(events[3].location, "A5-HTA5");

  const ics = generateIcsContent(events, "SV262");
  assert.ok(ics.includes("BEGIN:VCALENDAR"));
  assert.ok(ics.includes("X-WR-CALNAME:SV262"));
  assert.ok(ics.includes("DTSTART;TZID=Asia/Ho_Chi_Minh:20260901T070000"));
  assert.ok(ics.includes("SUMMARY:Tiếng Nhật - Kiến thức ngôn ngữ 4"));
  assert.ok(ics.includes("LOCATION:B10-205"));
  assert.ok(ics.includes("mã môn học: LA2025\\ntín chỉ: 0\\ntín chỉ học phí: 0\\nnhóm tổ: A02"));

  // Mock Google Calendar API v3 sync
  const postedEvents = [];
  let createdCal = false;
  const syncRes = await syncEventsToGoogleCalendar({
    accessToken: "ya29.mock",
    calendarName: "SV262",
    events,
    fetchFn: async (url, opts) => {
      assert.equal(opts.headers.Authorization, "Bearer ya29.mock");
      if (url.endsWith("/users/me/calendarList")) {
        return { ok: true, json: async () => ({ items: [] }) };
      }
      if (url.endsWith("/calendars")) {
        createdCal = true;
        return { ok: true, json: async () => ({ id: "cal-sv262", summary: "SV262" }) };
      }
      if (url.includes("/calendars/cal-sv262/events")) {
        postedEvents.push(JSON.parse(opts.body));
        return { ok: true, json: async () => ({ id: "ev-1" }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  assert.equal(createdCal, true);
  assert.equal(syncRes.calendarId, "cal-sv262");
  assert.equal(syncRes.createdCount, 4);
  assert.equal(postedEvents[0].summary, "Tiếng Nhật - Kiến thức ngôn ngữ 4");
  assert.equal(postedEvents[0].location, "B10-205");
  assert.deepEqual(postedEvents[0].recurrence, ["RRULE:FREQ=WEEKLY;UNTIL=20260915T165959Z"]);
});

test("google-calendar: custom 11-color palette, OAuth token/profile, and replaceExisting", async () => {
  assert.equal(GOOGLE_CALENDAR_COLORS.length, 11);

  const courses = [
    { course_code: "CO2003" },
    { course_code: "CO2011" },
    { course_code: "MT2013" },
  ];
  assignDistinctCourseColors(courses);
  const assignedSet = new Set(courses.map((c) => c.calendar_color_id));
  assert.equal(assignedSet.size, 3);

  const coloredEvents = buildCalendarEvents(
    [
      {
        course_code: "CO2003",
        course_name: "DSA",
        credits: 4,
        group_code: "L01",
        calendar_color_id: "11",
        sessions: [{ day: 2, start_period: 2, end_period: 4, room: "H6-201", weeks: [1, 2] }],
      },
    ],
    { semesterWeek1Monday: "2026-08-31", calendarName: "SV262" }
  );
  assert.equal(coloredEvents[0].colorId, "11");
  assert.equal(coloredEvents[0].colorHex, "#d50000");

  const auth = extractAuthFromRedirect(
    "https://ext.chromiumapp.org/oauth2#access_token=ya29.test&expires_in=3599"
  );
  assert.equal(auth.accessToken, "ya29.test");
  assert.equal(auth.expiresInSec, 3599);

  const user = await fetchGoogleUserInfo({
    accessToken: "ya29.test",
    fetchFn: async () => ({
      ok: true,
      json: async () => ({ email: "sv@hcmut.edu.vn", name: "Sinh Viên BK" }),
    }),
  });
  assert.equal(user.email, "sv@hcmut.edu.vn");
  assert.equal(user.name, "Sinh Viên BK");

  // replaceExisting reuses primary secondary calendar by clearing its events, deletes extra duplicates, and cleans primary duplicates
  const deletedCals = [];
  const clearedOldEvents = [];
  const deletedPrimaryEvents = [];
  let recreated = false;
  let insertedColor = "";
  const syncResult = await syncEventsToGoogleCalendar({
    accessToken: "ya29.test",
    calendarName: "SV262",
    events: coloredEvents,
    replaceExisting: true,
    cleanPrimaryDuplicates: true,
    sleepFn: async () => {},
    writeDelayMs: 0,
    fetchFn: async (url, opts) => {
      if (url.endsWith("/users/me/calendarList")) {
        return {
          ok: true,
          json: async () => ({
            items: [
              { id: "old-sv262-a", summary: "SV262", primary: false },
              { id: "old-sv262-b", summary: "SV262", primary: false },
            ],
          }),
        };
      }
      if (opts.method === "GET" && url.includes("/calendars/old-sv262-a/events")) {
        return {
          ok: true,
          json: async () => ({
            items: [{ id: "stale-ev-1" }, { id: "stale-ev-2" }],
          }),
        };
      }
      if (opts.method === "DELETE" && url.includes("/calendars/old-sv262-a/events/")) {
        clearedOldEvents.push(url.split("/").pop());
        return { ok: true, status: 204 };
      }
      if (opts.method === "DELETE" && url.endsWith("/calendars/old-sv262-b")) {
        deletedCals.push(url.split("/").pop());
        return { ok: true, status: 204 };
      }
      if (opts.method === "GET" && url.includes("/calendars/primary/events")) {
        return {
          ok: true,
          json: async () => ({
            items: [
              {
                id: "dup-co2003",
                iCalUID: "CO2003-L01@mybk-helper",
                description: "mã môn học: CO2003\nnhóm tổ: L01",
              },
              {
                id: "old-sem-la2021",
                description: "mã môn học: LA2021\nnhóm tổ: A01",
              },
              {
                id: "personal-meeting",
                summary: "Họp nhóm",
                description: "Họp ở thư viện",
              },
            ],
          }),
        };
      }
      if (opts.method === "DELETE" && url.includes("/calendars/primary/events/")) {
        deletedPrimaryEvents.push(url.split("/").pop());
        return { ok: true, status: 204 };
      }
      if (url.endsWith("/calendars") && opts.method === "POST") {
        recreated = true;
        return { ok: true, json: async () => ({ id: "new-sv262", summary: "SV262" }) };
      }
      if (opts.method === "POST" && url.includes("/calendars/old-sv262-a/events")) {
        insertedColor = JSON.parse(opts.body).colorId;
        return { ok: true, json: async () => ({ id: "ev-1" }) };
      }
      throw new Error(`Unexpected ${opts.method} ${url}`);
    },
  });
  assert.deepEqual(clearedOldEvents, ["stale-ev-1", "stale-ev-2"]);
  assert.deepEqual(deletedCals, ["old-sv262-b"]);
  assert.deepEqual(deletedPrimaryEvents, ["dup-co2003"]);
  assert.equal(syncResult.calendarId, "old-sv262-a");
  assert.equal(syncResult.cleanedPrimaryCount, 1);
  assert.equal(recreated, false);
  assert.equal(insertedColor, "11");

  // Direct cleanupPrimaryMyBKEvents without courseCodes removes all MyBK events but never personal ones
  const deletedDirect = [];
  const cleanRes = await cleanupPrimaryMyBKEvents({
    accessToken: "ya29.test",
    courseCodes: [],
    fetchFn: async (url, opts) => {
      if (opts.method === "GET" && url.includes("/calendars/primary/events")) {
        return {
          ok: true,
          json: async () => ({
            items: [
              { id: "bk-1", description: "mã môn học: SP1033\nnhóm tổ: A04" },
              { id: "personal-1", summary: "Sinh nhật", description: "Ăn tối" },
            ],
          }),
        };
      }
      if (opts.method === "DELETE" && url.includes("/calendars/primary/events/")) {
        deletedDirect.push(url.split("/").pop());
        return { ok: true, status: 204 };
      }
      throw new Error(`Unexpected ${opts.method} ${url}`);
    },
  });
  assert.equal(cleanRes.deletedCount, 1);
  assert.deepEqual(deletedDirect, ["bk-1"]);

  const denied = extractAuthFromRedirect("https://ef51.extensions.allizom.org/oauth2?error=access_denied");
  assert.equal(denied.error, "access_denied");
  assert.equal(denied.accessToken, "");
});

test("browser-api: popup launchWebAuthFlow intercepts Firefox allizom redirect and closes tab", async () => {
  const prevBrowser = globalThis.browser;
  const onUpdatedListeners = [];
  const onRemovedListeners = [];
  const removedTabs = [];
  const redirectBase = "https://ef51fea80696ff9c1c2fc99c0b8cd44914860691.extensions.allizom.org/oauth2";
  const finalRedirect = `${redirectBase}#iss=https%3A%2F%2Faccounts.google.com&access_token=ya29.ok&expires_in=3599`;

  globalThis.browser = {
    identity: {
      getRedirectURL: (p) => `https://ef51fea80696ff9c1c2fc99c0b8cd44914860691.extensions.allizom.org/${p}`,
    },
    windows: {
      create: async (opts) => {
        assert.equal(opts.type, "popup");
        setTimeout(() => {
          for (const fn of [...onUpdatedListeners]) {
            fn(501, { url: finalRedirect }, { id: 501, url: finalRedirect });
          }
        }, 10);
        return { id: 10, tabs: [{ id: 501, url: opts.url }] };
      },
    },
    tabs: {
      get: async (id) => ({ id, url: "https://accounts.google.com/o/oauth2/v2/auth" }),
      remove: async (id) => {
        removedTabs.push(id);
      },
      onUpdated: {
        addListener: (fn) => onUpdatedListeners.push(fn),
        removeListener: (fn) => {
          const i = onUpdatedListeners.indexOf(fn);
          if (i >= 0) onUpdatedListeners.splice(i, 1);
        },
      },
      onRemoved: {
        addListener: (fn) => onRemovedListeners.push(fn),
        removeListener: (fn) => {
          const i = onRemovedListeners.indexOf(fn);
          if (i >= 0) onRemovedListeners.splice(i, 1);
        },
      },
    },
  };

  try {
    const redirected = await ext.launchWebAuthFlow("https://accounts.google.com/o/oauth2/v2/auth", redirectBase);
    assert.equal(redirected, finalRedirect);
    assert.deepEqual(removedTabs, [501]);
    assert.equal(onUpdatedListeners.length, 0);
    assert.equal(onRemovedListeners.length, 0);
    const parsed = extractAuthFromRedirect(redirected);
    assert.equal(parsed.accessToken, "ya29.ok");
    assert.equal(parsed.expiresInSec, 3599);
  } finally {
    if (prevBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = prevBrowser;
  }
});

test("google-calendar: retries 403 rateLimitExceeded with backoff and fails fast on 403 forbidden", async () => {
  const sampleEvents = [
    {
      courseCode: "LA1003",
      summary: "Tiếng Nhật - Kỹ năng ngôn ngữ",
      location: "B10-205",
      description: "mã môn học: LA1003\nnhóm tổ: A02",
      colorId: "6",
      startDateTime: "2026-12-08T07:00:00+07:00",
      endDateTime: "2026-12-08T08:50:00+07:00",
    },
  ];

  const retrySleeps = [];
  let postAttempts = 0;
  const retryRes = await syncEventsToGoogleCalendar({
    accessToken: "ya29.test",
    calendarName: "SV262",
    events: sampleEvents,
    replaceExisting: false,
    sleepFn: async (ms) => {
      retrySleeps.push(ms);
    },
    writeDelayMs: 0,
    fetchFn: async (url, opts) => {
      if (url.endsWith("/users/me/calendarList")) {
        return {
          ok: true,
          json: async () => ({
            items: [{ id: "cal-sv262", summary: "SV262", primary: false }],
          }),
        };
      }
      if (opts.method === "POST" && url.includes("/calendars/cal-sv262/events")) {
        postAttempts += 1;
        if (postAttempts <= 2) {
          return {
            ok: false,
            status: 403,
            text: async () =>
              JSON.stringify({
                error: {
                  errors: [{ reason: "rateLimitExceeded", message: "Rate Limit Exceeded" }],
                  message: "Rate Limit Exceeded",
                },
              }),
          };
        }
        return { ok: true, json: async () => ({ id: "ev-created" }) };
      }
      throw new Error(`Unexpected ${opts.method} ${url}`);
    },
  });
  assert.equal(postAttempts, 3);
  assert.deepEqual(retrySleeps, [1000, 2000]);
  assert.equal(retryRes.createdCount, 1);

  const forbiddenSleeps = [];
  let forbiddenAttempts = 0;
  await assert.rejects(
    () =>
      syncEventsToGoogleCalendar({
        accessToken: "ya29.test",
        calendarName: "SV262",
        events: sampleEvents,
        replaceExisting: false,
        sleepFn: async (ms) => {
          forbiddenSleeps.push(ms);
        },
        writeDelayMs: 0,
        fetchFn: async (url, opts) => {
          if (url.endsWith("/users/me/calendarList")) {
            return {
              ok: true,
              json: async () => ({
                items: [{ id: "cal-sv262", summary: "SV262", primary: false }],
              }),
            };
          }
          if (opts.method === "POST" && url.includes("/calendars/cal-sv262/events")) {
            forbiddenAttempts += 1;
            return {
              ok: false,
              status: 403,
              json: async () => ({
                error: {
                  errors: [{ reason: "forbidden", message: "Insufficient Permission" }],
                  message: "Insufficient Permission",
                },
              }),
            };
          }
          throw new Error(`Unexpected ${opts.method} ${url}`);
        },
      }),
    (err) => {
      assert.match(err.message, /HTTP 403/);
      assert.match(err.message, /forbidden/);
      assert.match(err.message, /Insufficient Permission/);
      return true;
    }
  );
  assert.equal(forbiddenAttempts, 1);
  assert.deepEqual(forbiddenSleeps, []);
});

test("mybk-api: parseKetQuaHtml sets canDrop and xoaKetQuaDangKy handles HTML and JSON responses", async () => {
  const ketQuaHtml = `
    <div class="panel panel-default">
      <div class="panel-heading"><h4 class="panel-title"><div class="row">
        <div class="col-md-8"><a href="javascript:hieuChinhKetQuaDangKyForm(11111)"> LA2025 - Tiếng Nhật 4 </a></div>
        <div class="col-md-1">0.0</div>
        <div class="col-md-1"><label onclick="xoaKetQuaDangKy(11111, 'LA2025');"></label></div>
      </div></h4></div>
      <div class="panel-body"><table><tr><td>A02</td></tr></table></div>
    </div>
    <div class="panel panel-default">
      <div class="panel-heading"><h4 class="panel-title"><div class="row">
        <div class="col-md-8"><a href="javascript:hieuChinhKetQuaDangKyForm(22222)"> CO2003 - CTDL </a></div>
        <div class="col-md-1">4.0</div>
      </div></h4></div>
      <div class="panel-body"><table><tr><td>L01</td></tr></table></div>
    </div>
  `;
  const parsed = parseKetQuaHtml(ketQuaHtml);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].ketquaId, "11111");
  assert.equal(parsed[0].courseCode, "LA2025");
  assert.equal(parsed[0].canDrop, true);
  assert.equal(parsed[1].ketquaId, "22222");
  assert.equal(parsed[1].courseCode, "CO2003");
  assert.equal(parsed[1].canDrop, false);

  const calls = [];
  const clientOk = new MyBKApiClient({
    fetchFn: async (url, opts) => {
      calls.push({ url, method: opts.method, body: opts.body });
      return {
        type: "basic",
        status: 200,
        ok: true,
        text: async () => "<div>OK</div>",
      };
    },
  });
  const okRes = await clientOk.xoaKetQuaDangKy("11111");
  assert.equal(okRes.ok, true);
  assert.ok(calls[0].url.endsWith("xoaKetQuaDangKy.action"));
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].body, "ketquaId=11111");

  const clientErr = new MyBKApiClient({
    fetchFn: async () => ({
      type: "basic",
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ code: "ERROR", msg: "Không thể hủy lớp đã khóa" }),
    }),
  });
  const errRes = await clientErr.xoaKetQuaDangKy("22222");
  assert.equal(errRes.ok, false);
  assert.equal(errRes.message, "Không thể hủy lớp đã khóa");
});

test("watcher: autoDropUnlisted drops absent/disabled courses, skips locked, supports dryRun & drop-only completion", async () => {
  const makeDropApi = (existingList) => ({
    dropCalls: [],
    dangKyCalls: [],
    confirmCalls: 0,
    async selectDotDK() {
      return { ok: true, code: "HTML", message: "OK", raw: "" };
    },
    async getKetQuaDangKy() {
      return existingList;
    },
    async xoaKetQuaDangKy(ketquaId) {
      this.dropCalls.push(ketquaId);
      return { ok: true, code: "HTML", message: "Đã hủy", raw: "" };
    },
    async searchMonHoc(msmh) {
      if (msmh === "CO2003") return [{ monHocId: "101", courseCode: "CO2003", name: "DSA" }];
      if (msmh === "CO2011") return [{ monHocId: "102", courseCode: "CO2011", name: "Math" }];
      return [];
    },
    async getNhomLop(monHocId) {
      if (monHocId === "101") {
        return [{ nlmhId: "9001", monHocId: "101", groupCode: "L01", enrolled: 40, capacity: 50, remaining: 10 }];
      }
      if (monHocId === "102") {
        return [{ nlmhId: "9102", monHocId: "102", groupCode: "L02", enrolled: 40, capacity: 50, remaining: 10 }];
      }
      return [];
    },
    async dangKy(nlmhId) {
      this.dangKyCalls.push(nlmhId);
      return { ok: true, code: "SUCCESS", message: "Đã ĐK", raw: "{}" };
    },
    async xacNhanKetQua() {
      this.confirmCalls += 1;
      return { ok: true, code: "SUCCESS", message: "OK", raw: "{}" };
    },
    async checkSession() {
      return true;
    },
  });

  // 1. Real mode: CO2003 kept, SP1033 (disabled) + MT1003 (unlisted) dropped, SA0004 locked (canDrop=false) skipped, CO2011 registered
  const apiReal = makeDropApi([
    { ketquaId: "10", canDrop: true, courseCode: "CO2003", groupCode: "L01", rawText: "CO2003 L01" },
    { ketquaId: "11", canDrop: true, courseCode: "SP1033", groupCode: "A04", rawText: "SP1033 A04" },
    { ketquaId: "12", canDrop: true, courseCode: "MT1003", groupCode: "L03", rawText: "MT1003 L03" },
    { ketquaId: "13", canDrop: false, courseCode: "SA0004", groupCode: "A02", rawText: "SA0004 A02" },
  ]);
  const coursesReal = [
    ...sampleWatcherCourses(),
    {
      course_code: "SP1033",
      name: "Kinh tế chính trị",
      enabled: false,
      options: [{ group_code: "A04", priority: 1, sessions: [] }],
    },
  ];
  const eventsReal = [];
  let latestStatuses = [];
  const wReal = new CourseWatcher({
    api: apiReal,
    courses: coursesReal,
    settings: { minIntervalSec: 0, maxIntervalSec: 0, autoConfirm: true, autoDropUnlisted: true },
    sleepFn: async () => {},
    onEvent: (ev) => eventsReal.push(ev),
    onStatusChange: (s) => {
      latestStatuses = s;
    },
  });
  const doneReal = await wReal.start();
  assert.deepEqual(apiReal.dropCalls, ["11", "12"]);
  assert.deepEqual(wReal.droppedCourses, ["SP1033", "MT1003"]);
  assert.deepEqual(apiReal.dangKyCalls, ["9102"]);
  assert.deepEqual(doneReal, ["CO2003", "CO2011"]);
  // 1 confirm after drops + 1 confirm after CO2011 registration
  assert.equal(apiReal.confirmCalls, 2);
  assert.equal(
    latestStatuses.find((s) => s.courseCode === "SA0004")?.status,
    "drop_failed"
  );
  assert.equal(
    latestStatuses.find((s) => s.courseCode === "SP1033")?.status,
    "dropped"
  );
  assert.ok(eventsReal.some((ev) => ev.type === "WARN" && ev.courseCode === "SA0004"));
  assert.ok(eventsReal.some((ev) => ev.type === "DROPPED" && ev.courseCode === "MT1003" && ev.dryRun === false));

  // 2. Dry-run mode: never calls xoaKetQuaDangKy or xacNhanKetQua
  const apiDry = makeDropApi([
    { ketquaId: "12", canDrop: true, courseCode: "MT1003", groupCode: "L03", rawText: "MT1003 L03" },
  ]);
  const eventsDry = [];
  const wDry = new CourseWatcher({
    api: apiDry,
    courses: [sampleWatcherCourses()[0]],
    settings: { minIntervalSec: 0, maxIntervalSec: 0, dryRun: true, autoDropUnlisted: true },
    sleepFn: async () => {},
    onEvent: (ev) => eventsDry.push(ev),
  });
  await wDry.start();
  assert.deepEqual(apiDry.dropCalls, []);
  assert.deepEqual(apiDry.dangKyCalls, []);
  assert.equal(apiDry.confirmCalls, 0);
  assert.deepEqual(wDry.droppedCourses, ["MT1003"]);
  assert.ok(eventsDry.some((ev) => ev.type === "DROPPED" && ev.courseCode === "MT1003" && ev.dryRun === true));

  // 3. Drop-only completion: all desired courses already registered + 1 unlisted dropped -> emits COMPLETE cleanly
  const apiDropOnly = makeDropApi([
    { ketquaId: "10", canDrop: true, courseCode: "CO2003", groupCode: "L01", rawText: "CO2003 L01" },
    { ketquaId: "12", canDrop: true, courseCode: "MT1003", groupCode: "L03", rawText: "MT1003 L03" },
  ]);
  const eventsDropOnly = [];
  const wDropOnly = new CourseWatcher({
    api: apiDropOnly,
    courses: [sampleWatcherCourses()[0]],
    settings: { minIntervalSec: 0, maxIntervalSec: 0, autoConfirm: true, autoDropUnlisted: true },
    sleepFn: async () => {},
    onEvent: (ev) => eventsDropOnly.push(ev),
  });
  const doneDropOnly = await wDropOnly.start();
  assert.deepEqual(doneDropOnly, ["CO2003"]);
  assert.deepEqual(apiDropOnly.dropCalls, ["12"]);
  const completeEv = eventsDropOnly.find((ev) => ev.type === "COMPLETE");
  assert.ok(completeEv);
  assert.ok(completeEv.message.includes("MT1003"));

  // 4. Default (autoDropUnlisted: false): never calls xoaKetQuaDangKy
  const apiDefault = makeDropApi([
    { ketquaId: "12", canDrop: true, courseCode: "MT1003", groupCode: "L03", rawText: "MT1003 L03" },
  ]);
  const wDefault = new CourseWatcher({
    api: apiDefault,
    courses: [sampleWatcherCourses()[0]],
    settings: { minIntervalSec: 0, maxIntervalSec: 0 },
    sleepFn: async () => {},
  });
  await wDefault.start();
  assert.deepEqual(apiDefault.dropCalls, []);

  // 5. Empty desiredCourseCodes guard: never drops all courses accidentally
  const apiEmpty = makeDropApi([
    { ketquaId: "12", canDrop: true, courseCode: "MT1003", groupCode: "L03", rawText: "MT1003 L03" },
  ]);
  const eventsEmpty = [];
  const wEmpty = new CourseWatcher({
    api: apiEmpty,
    courses: [{ ...sampleWatcherCourses()[0], enabled: false }],
    settings: { minIntervalSec: 0, maxIntervalSec: 0, autoDropUnlisted: true },
    sleepFn: async () => {},
    onEvent: (ev) => eventsEmpty.push(ev),
  });
  await wEmpty.start();
  assert.deepEqual(apiEmpty.dropCalls, []);
  assert.ok(eventsEmpty.some((ev) => ev.type === "WARN"));
});
