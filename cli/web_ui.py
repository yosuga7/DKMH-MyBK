"""Zero-dependency localhost web UI for visual schedule planning (soạn lịch sẵn)."""

from __future__ import annotations

import json
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from models import Course, PlanConfig, load_plan, save_plan
from planner import generate_valid_schedules

_HTML_PAGE = r"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>MyBK ĐKMH - Soạn lịch sẵn</title>
  <style>
    :root {
      --bg: #0f172a;
      --panel: #1e293b;
      --panel-2: #0b1220;
      --border: #334155;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --green: #22c55e;
      --red: #ef4444;
      --amber: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 14px 20px;
      background: var(--panel-2);
      border-bottom: 1px solid var(--border);
      gap: 12px;
      flex-wrap: wrap;
    }
    header h1 { margin: 0; font-size: 18px; }
    .toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    button {
      cursor: pointer;
      border: 1px solid var(--border);
      background: #273549;
      color: var(--text);
      padding: 7px 12px;
      border-radius: 6px;
      font-size: 13px;
    }
    button:hover { border-color: var(--accent); }
    button.primary { background: #0284c7; border-color: #0ea5e9; color: #fff; font-weight: 600; }
    button.success { background: #15803d; border-color: #22c55e; color: #fff; font-weight: 600; }
    button.danger { background: #7f1d1d; border-color: #ef4444; color: #fecaca; }
    button.sm { padding: 4px 8px; font-size: 12px; }
    .layout {
      display: grid;
      grid-template-columns: 460px 1fr;
      gap: 16px;
      padding: 16px;
      align-items: start;
    }
    @media (max-width: 1100px) { .layout { grid-template-columns: 1fr; } }
    .panel {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px;
    }
    .course-card {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      margin-bottom: 12px;
    }
    .row { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; flex-wrap: wrap; }
    input, select {
      background: #0f172a;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 5px 8px;
      font-size: 12px;
    }
    input.code { width: 88px; text-transform: uppercase; font-weight: 600; }
    input.num { width: 58px; }
    input.grow { flex: 1; min-width: 120px; }
    .group-box {
      border-left: 3px solid var(--accent);
      background: rgba(30, 41, 59, 0.55);
      padding: 8px;
      margin: 8px 0;
      border-radius: 0 6px 6px 0;
    }
    .session-row {
      display: flex;
      gap: 6px;
      align-items: center;
      margin-top: 6px;
      flex-wrap: wrap;
      font-size: 12px;
    }
    .plan-bar {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: wrap;
      margin-bottom: 12px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }
    table.tkb {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 12px;
    }
    table.tkb th, table.tkb td {
      border: 1px solid var(--border);
      padding: 4px;
      vertical-align: top;
      min-height: 30px;
      height: 32px;
    }
    table.tkb th { background: var(--panel-2); text-align: center; }
    table.tkb td.period-col {
      width: 58px;
      text-align: center;
      color: var(--muted);
      background: var(--panel-2);
      font-weight: 600;
    }
    tr.noon-sep td { border-top: 2px solid #475569; }
    .slot-pill {
      border-radius: 5px;
      padding: 4px 6px;
      margin-bottom: 3px;
      font-size: 11px;
      line-height: 1.3;
      color: #0b1220;
      font-weight: 600;
    }
    .slot-conflict {
      background: #fecaca !important;
      border: 2px solid var(--red);
      color: #7f1d1d !important;
    }
    .status { font-size: 13px; color: var(--muted); }
    .status.ok { color: var(--green); }
    .status.err { color: var(--red); }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>MyBK ĐKMH — Trình soạn lịch &amp; xếp tổ hợp tự động</h1>
      <div id="statusMsg" class="status">Đang tải kế hoạch...</div>
    </div>
    <div class="toolbar">
      <button onclick="addCourse()">+ Thêm môn học</button>
      <button class="primary" onclick="generatePlans()">Tự động xếp lịch</button>
      <button class="success" onclick="savePlan()">Lưu kế hoạch (plan.json)</button>
    </div>
  </header>

  <div class="layout">
    <div class="panel">
      <h2 style="margin-top:0;font-size:15px;">Danh sách môn &amp; nhóm lớp dự phòng</h2>
      <div id="coursesContainer"></div>
    </div>

    <div class="panel">
      <div class="plan-bar">
        <strong>Xem thời khóa biểu:</strong>
        <select id="planSelect" onchange="onSelectPlan()" style="min-width:260px;">
          <option value="-1">Xem trước các nhóm ưu tiên 1 (hiện tại)</option>
        </select>
        <button onclick="applySelectedPlanToPriority()">Đặt phương án này làm ưu tiên 1</button>
        <span id="planMeta" class="status"></span>
      </div>
      <div id="timetableWrap"></div>
    </div>
  </div>

<script>
const COLORS = ['#38bdf8', '#4ade80', '#fbbf24', '#c084fc', '#fb7185', '#2dd4bf', '#a3e635', '#f472b6'];
let state = { selected_plan_index: 0, courses: [] };
let generatedPlans = [];

function setStatus(text, cls = '') {
  const el = document.getElementById('statusMsg');
  el.textContent = text;
  el.className = 'status ' + cls;
}

function parseWeeks(str) {
  const out = [];
  for (const part of String(str || '').split(',')) {
    const p = part.trim();
    if (!p) continue;
    if (p.includes('-')) {
      const [a, b] = p.split('-').map(x => parseInt(x.trim(), 10));
      if (!isNaN(a) && !isNaN(b) && a <= b) {
        for (let w = a; w <= b; w++) out.push(w);
      }
    } else {
      const n = parseInt(p, 10);
      if (!isNaN(n)) out.push(n);
    }
  }
  return out;
}

function formatWeeks(arr) {
  if (!arr || !arr.length) return '';
  const sorted = [...arr].sort((a, b) => a - b);
  if (sorted.length > 2) {
    let contiguous = true;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] !== sorted[i - 1] + 1) { contiguous = false; break; }
    }
    if (contiguous) return `${sorted[0]}-${sorted[sorted.length - 1]}`;
  }
  return sorted.join(',');
}

async function loadPlan() {
  const resp = await fetch('/api/plan');
  state = await resp.json();
  if (!Array.isArray(state.courses)) state.courses = [];
  renderCourses();
  await generatePlans();
  setStatus('Đã tải kế hoạch từ plan.json', 'ok');
}

function addCourse() {
  state.courses.push({
    course_code: 'CO0000',
    name: 'Môn học mới',
    mon_hoc_id: '',
    enabled: true,
    options: [{
      group_code: 'L01',
      priority: 1,
      nlmh_id: '',
      extra_nlmh_ids: [],
      note: '',
      sessions: [{ day: 2, start_period: 2, end_period: 4, weeks: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15], room: '', kind: 'LT' }]
    }]
  });
  renderCourses();
  renderTimetable();
}

function removeCourse(ci) {
  state.courses.splice(ci, 1);
  renderCourses();
  renderTimetable();
}

function addGroup(ci) {
  const opts = state.courses[ci].options;
  opts.push({
    group_code: `L0${opts.length + 1}`,
    priority: opts.length + 1,
    nlmh_id: '',
    extra_nlmh_ids: [],
    note: '',
    sessions: [{ day: 2, start_period: 2, end_period: 4, weeks: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15], room: '', kind: 'LT' }]
  });
  renderCourses();
  renderTimetable();
}

function removeGroup(ci, gi) {
  state.courses[ci].options.splice(gi, 1);
  renderCourses();
  renderTimetable();
}

function addSession(ci, gi) {
  state.courses[ci].options[gi].sessions.push({
    day: 5, start_period: 7, end_period: 8, weeks: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15], room: '', kind: 'BT'
  });
  renderCourses();
  renderTimetable();
}

function removeSession(ci, gi, si) {
  state.courses[ci].options[gi].sessions.splice(si, 1);
  renderCourses();
  renderTimetable();
}

function renderCourses() {
  const wrap = document.getElementById('coursesContainer');
  wrap.innerHTML = '';
  state.courses.forEach((c, ci) => {
    const card = document.createElement('div');
    card.className = 'course-card';
    card.innerHTML = `
      <div class="row">
        <label title="Bật/tắt canh môn này">
          <input type="checkbox" ${c.enabled ? 'checked' : ''} onchange="state.courses[${ci}].enabled=this.checked; renderTimetable();">
        </label>
        <input class="code" value="${c.course_code}" placeholder="Mã môn" oninput="state.courses[${ci}].course_code=this.value.toUpperCase(); renderTimetable();">
        <input class="grow" value="${c.name || ''}" placeholder="Tên môn học" oninput="state.courses[${ci}].name=this.value;">
        <input class="num" value="${c.mon_hoc_id || ''}" placeholder="monHocId" title="monHocId (tùy chọn)" oninput="state.courses[${ci}].mon_hoc_id=this.value.trim();">
        <button class="sm danger" onclick="removeCourse(${ci})">Xóa</button>
      </div>
      <div id="groups_${ci}"></div>
      <button class="sm" onclick="addGroup(${ci})">+ Thêm nhóm dự phòng</button>
    `;
    wrap.appendChild(card);

    const gWrap = card.querySelector(`#groups_${ci}`);
    c.options.forEach((g, gi) => {
      const gDiv = document.createElement('div');
      gDiv.className = 'group-box';
      gDiv.innerHTML = `
        <div class="row">
          <span style="font-size:12px;color:var(--muted);">Nhóm:</span>
          <input class="code" style="width:66px;" value="${g.group_code}" oninput="state.courses[${ci}].options[${gi}].group_code=this.value; renderTimetable();">
          <span style="font-size:12px;color:var(--muted);">Ưu tiên:</span>
          <input class="num" type="number" min="1" value="${g.priority}" oninput="state.courses[${ci}].options[${gi}].priority=parseInt(this.value||1,10); renderTimetable();">
          <input style="width:92px;" value="${g.nlmh_id || ''}" placeholder="NLMHId" title="NLMHId (tùy chọn)" oninput="state.courses[${ci}].options[${gi}].nlmh_id=this.value.trim();">
          <button class="sm danger" onclick="removeGroup(${ci}, ${gi})">Xóa nhóm</button>
        </div>
        <div id="sess_${ci}_${gi}"></div>
        <button class="sm" style="margin-top:6px;" onclick="addSession(${ci}, ${gi})">+ Thêm buổi học</button>
      `;
      gWrap.appendChild(gDiv);

      const sWrap = gDiv.querySelector(`#sess_${ci}_${gi}`);
      (g.sessions || []).forEach((s, si) => {
        const sRow = document.createElement('div');
        sRow.className = 'session-row';
        sRow.innerHTML = `
          <select onchange="state.courses[${ci}].options[${gi}].sessions[${si}].day=parseInt(this.value,10); renderTimetable();">
            ${[2,3,4,5,6,7].map(d => `<option value="${d}" ${s.day===d?'selected':''}>Thứ ${d}</option>`).join('')}
          </select>
          <span>Tiết</span>
          <input class="num" type="number" min="1" max="16" value="${s.start_period}" oninput="state.courses[${ci}].options[${gi}].sessions[${si}].start_period=parseInt(this.value||1,10); renderTimetable();">
          <span>-</span>
          <input class="num" type="number" min="1" max="16" value="${s.end_period}" oninput="state.courses[${ci}].options[${gi}].sessions[${si}].end_period=parseInt(this.value||1,10); renderTimetable();">
          <select onchange="state.courses[${ci}].options[${gi}].sessions[${si}].kind=this.value; renderTimetable();">
            ${['LT','BT','TN'].map(k => `<option value="${k}" ${(s.kind||'LT')===k?'selected':''}>${k}</option>`).join('')}
          </select>
          <input style="width:68px;" value="${s.room || ''}" placeholder="Phòng" oninput="state.courses[${ci}].options[${gi}].sessions[${si}].room=this.value; renderTimetable();">
          <input style="width:80px;" value="${formatWeeks(s.weeks)}" placeholder="Tuần 1-15" title="Tuần học VD: 1-15 hoặc 2,4,6" oninput="state.courses[${ci}].options[${gi}].sessions[${si}].weeks=parseWeeks(this.value);">
          <button class="sm danger" onclick="removeSession(${ci}, ${gi}, ${si})">×</button>
        `;
        sWrap.appendChild(sRow);
      });
    });
  });
}

async function generatePlans() {
  try {
    const resp = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courses: state.courses })
    });
    const data = await resp.json();
    generatedPlans = data.plans || [];
    const sel = document.getElementById('planSelect');
    sel.innerHTML = '<option value="-1">Xem trước các nhóm ưu tiên 1 (hiện tại)</option>';
    generatedPlans.forEach((p, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      const summary = p.selections.map(x => `${x.course_code}(${x.group_code})`).join(', ');
      opt.textContent = `Phương án #${idx + 1} [NV=${p.score}, ${p.days_count} ngày]: ${summary}`;
      sel.appendChild(opt);
    });
    if (generatedPlans.length > 0) {
      sel.value = '0';
      setStatus(`Tìm thấy ${generatedPlans.length} phương án không trùng lịch.`, 'ok');
    } else {
      sel.value = '-1';
      setStatus('Không có tổ hợp nào không trùng lịch! Hãy thêm nhóm dự phòng.', 'err');
    }
    renderTimetable();
  } catch (e) {
    setStatus('Lỗi khi xếp lịch: ' + e, 'err');
  }
}

function onSelectPlan() { renderTimetable(); }

function applySelectedPlanToPriority() {
  const idx = parseInt(document.getElementById('planSelect').value, 10);
  if (idx < 0 || !generatedPlans[idx]) return;
  const chosen = generatedPlans[idx];
  chosen.selections.forEach(selItem => {
    const c = state.courses.find(x => x.course_code === selItem.course_code);
    if (!c) return;
    let rank = 2;
    c.options.forEach(opt => {
      if (opt.group_code === selItem.group_code) {
        opt.priority = 1;
      } else {
        opt.priority = rank++;
      }
    });
  });
  state.selected_plan_index = idx;
  renderCourses();
  renderTimetable();
  setStatus(`Đã đặt Phương án #${idx + 1} làm ưu tiên 1. Nhớ bấm Lưu kế hoạch!`, 'ok');
}

async function savePlan() {
  try {
    const resp = await fetch('/api/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state)
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || 'Save failed');
    state = data.plan;
    setStatus('Đã lưu kế hoạch vào config/plan.json!', 'ok');
  } catch (e) {
    setStatus('Lỗi khi lưu: ' + e.message, 'err');
  }
}

function renderTimetable() {
  const idx = parseInt(document.getElementById('planSelect').value, 10);
  let items = [];
  if (idx >= 0 && generatedPlans[idx]) {
    items = generatedPlans[idx].selections;
    document.getElementById('planMeta').textContent = `Tổng điểm NV: ${generatedPlans[idx].score} | Số ngày học: ${generatedPlans[idx].days_count}`;
  } else {
    document.getElementById('planMeta').textContent = 'Đang xem nhóm ưu tiên nhỏ nhất của từng môn';
    items = state.courses.filter(c => c.enabled && c.options && c.options.length).map(c => {
      const best = [...c.options].sort((a, b) => a.priority - b.priority)[0];
      return { course_code: c.course_code, group_code: best.group_code, sessions: best.sessions || [] };
    });
  }

  const colorMap = {};
  items.forEach((it, i) => { colorMap[it.course_code] = COLORS[i % COLORS.length]; });

  // Build lookup: cell[day][period] -> list of block info
  const grid = {};
  for (let d = 2; d <= 7; d++) {
    grid[d] = {};
    for (let p = 1; p <= 16; p++) grid[d][p] = [];
  }
  items.forEach(it => {
    (it.sessions || []).forEach(s => {
      for (let p = s.start_period; p <= s.end_period; p++) {
        if (grid[s.day] && grid[s.day][p]) {
          grid[s.day][p].push({
            course_code: it.course_code,
            group_code: it.group_code,
            kind: s.kind || 'LT',
            room: s.room || '',
            range: `t${s.start_period}-${s.end_period}`,
            weeks: formatWeeks(s.weeks)
          });
        }
      }
    });
  });

  let html = '<table class="tkb"><thead><tr><th>Tiết</th>';
  for (let d = 2; d <= 7; d++) html += `<th>Thứ ${d}</th>`;
  html += '</tr></thead><tbody>';

  for (let p = 1; p <= 16; p++) {
    const cls = (p === 7 || p === 13) ? ' class="noon-sep"' : '';
    html += `<tr${cls}><td class="period-col">${p}</td>`;
    for (let d = 2; d <= 7; d++) {
      const entries = grid[d][p];
      const conflict = entries.length > 1;
      const pills = entries.map(e => {
        const cCls = conflict ? 'slot-pill slot-conflict' : 'slot-pill';
        const bg = conflict ? '' : `style="background:${colorMap[e.course_code]};"`;
        const wText = e.weeks ? ` | w:${e.weeks}` : '';
        return `<div class="${cCls}" ${bg}>${e.course_code} (${e.group_code}) [${e.kind}] ${e.room}${wText}</div>`;
      }).join('');
      html += `<td>${pills}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table>';
  document.getElementById('timetableWrap').innerHTML = html;
}

loadPlan();
</script>
</body>
</html>
"""


def _make_handler(plan_path: Path) -> type[BaseHTTPRequestHandler]:
    class PlannerHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, status: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8"))

        def do_GET(self) -> None:
            if self.path == "/" or self.path.startswith("/?"):
                body = _HTML_PAGE.encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path == "/api/plan":
                plan = load_plan(plan_path)
                self._send_json(HTTPStatus.OK, plan.to_dict())
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found"})

        def do_POST(self) -> None:
            try:
                payload = self._read_json()
            except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
                return

            if self.path == "/api/plan":
                try:
                    plan = PlanConfig.from_dict(payload)
                    save_plan(plan_path, plan)
                except (KeyError, TypeError, ValueError) as exc:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": f"Dữ liệu không hợp lệ: {exc}"},
                    )
                    return
                self._send_json(HTTPStatus.OK, {"ok": True, "plan": plan.to_dict()})
                return

            if self.path == "/api/generate":
                try:
                    raw_courses = payload.get("courses", [])
                    courses = [Course.from_dict(c) for c in raw_courses]
                    plans = generate_valid_schedules(courses, max_results=30)
                except (KeyError, TypeError, ValueError) as exc:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": f"Dữ liệu môn học không hợp lệ: {exc}"},
                    )
                    return
                self._send_json(
                    HTTPStatus.OK,
                    {"ok": True, "plans": [p.to_dict() for p in plans]},
                )
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found"})

    return PlannerHandler


def create_server(
    plan_path: str | Path,
    host: str = "127.0.0.1",
    port: int = 8765,
) -> ThreadingHTTPServer:
    """Create the localhost HTTP server for the schedule planner UI."""
    handler_cls = _make_handler(Path(plan_path))
    return ThreadingHTTPServer((host, port), handler_cls)


def serve_ui(
    plan_path: str | Path,
    host: str = "127.0.0.1",
    port: int = 8765,
) -> None:
    """Run the localhost schedule planner UI until interrupted."""
    server = create_server(plan_path, host=host, port=port)
    actual_port = server.server_address[1]
    print(f"Đang mở giao diện soạn lịch tại: http://{host}:{actual_port}")
    print("Nhấn Ctrl+C để dừng server.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nĐã dừng giao diện soạn lịch.")
    finally:
        server.server_close()
