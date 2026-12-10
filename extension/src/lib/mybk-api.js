/**
 * Pure-JS MyBK DKMH API client and HTML/JSON parsers.
 * Works identically inside Chrome/Firefox extensions and Node.js tests.
 */

export const BASE_URL = "https://mybk.hcmut.edu.vn/dkmh/";

const LOGIN_MARKERS = [
  "sso.hcmut.edu.vn",
  "cas/login",
  "j_spring_security_check",
  'id="fm1"',
  "id='fm1'",
];

export class MyBKError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "MyBKError";
    this.status = status;
  }
}

export class SessionExpiredError extends MyBKError {
  constructor(message = "Phiên đăng nhập MyBK đã hết hạn.") {
    super(message, 401);
    this.name = "SessionExpiredError";
  }
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCharCode(Number.parseInt(hex, 16))
    );
}

function cleanWs(str) {
  return decodeHtmlEntities(str).normalize("NFC").replace(/\s+/g, " ").trim();
}

function stripTags(html) {
  return cleanWs(String(html || "").replace(/<[^>]+>/g, " "));
}

function parseAttributes(attrStr) {
  const attrs = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = attrRe.exec(attrStr)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

function collectAttrsFromHtml(htmlFragment) {
  const attrsList = [];
  const tagRe = /<[a-zA-Z0-9]+\b([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(htmlFragment)) !== null) {
    const parsed = parseAttributes(m[1]);
    if (Object.keys(parsed).length > 0) attrsList.push(parsed);
  }
  return attrsList;
}

function extractTableObjects(html) {
  const src = String(html || "");
  const tagRe = /<(\/?)(table|tr|td|th)\b([^>]*)>/gi;
  const tableStack = [];
  const completedTables = [];

  function makeTable(start, attrs, isSynthetic = false) {
    return {
      start,
      end: -1,
      attrs,
      isSynthetic,
      rows: [],
      childTables: [],
      currentRow: null,
      cellDepth: 0,
      currentCellStart: -1,
      rawHtml: "",
    };
  }

  function finalizeRow(table, endIdx) {
    const row = table.currentRow;
    if (!row) return;
    if (table.currentCellStart >= 0) {
      row.cells.push(stripTags(src.slice(table.currentCellStart, endIdx)));
      table.currentCellStart = -1;
      table.cellDepth = 0;
    }
    row.rawHtml = src.slice(row.start, endIdx);
    // Strip nested tables before extracting row-level text & attributes
    let ownHtml = row.rawHtml;
    for (const child of row.childTables) {
      if (child.rawHtml) ownHtml = ownHtml.replace(child.rawHtml, " ");
    }
    row.rawText = stripTags(ownHtml);
    row.attrsList = collectAttrsFromHtml(ownHtml);
    table.rows.push(row);
    table.currentRow = null;
  }

  let match;
  while ((match = tagRe.exec(src)) !== null) {
    const isClose = match[1] === "/";
    const tag = match[2].toLowerCase();
    const attrStr = match[3] || "";
    const tagStart = match.index;
    const tagEnd = tagStart + match[0].length;

    if (tag === "table") {
      if (!isClose) {
        const tbl = makeTable(tagStart, parseAttributes(attrStr), false);
        const parent = tableStack[tableStack.length - 1];
        if (parent) {
          parent.childTables.push(tbl);
          if (parent.currentRow) parent.currentRow.childTables.push(tbl);
        }
        tableStack.push(tbl);
      } else if (tableStack.length > 0) {
        const tbl = tableStack.pop();
        finalizeRow(tbl, tagStart);
        tbl.end = tagEnd;
        tbl.rawHtml = src.slice(tbl.start, tagEnd);
        completedTables.push(tbl);
      }
      continue;
    }

    if (!isClose && tableStack.length === 0) {
      tableStack.push(makeTable(tagStart, {}, true));
    }
    const curTable = tableStack[tableStack.length - 1];
    if (!curTable) continue;

    if (tag === "tr") {
      if (!isClose) {
        if (curTable.currentRow) finalizeRow(curTable, tagStart);
        curTable.currentRow = {
          start: tagStart,
          trAttrs: parseAttributes(attrStr),
          cells: [],
          childTables: [],
          hasHeaderTag: false,
          attrsList: [],
          rawText: "",
          rawHtml: "",
        };
      } else {
        finalizeRow(curTable, tagEnd);
      }
      continue;
    }

    if ((tag === "td" || tag === "th") && curTable.currentRow) {
      if (!isClose) {
        if (curTable.cellDepth === 0) {
          curTable.currentCellStart = tagEnd;
          if (tag === "th") curTable.currentRow.hasHeaderTag = true;
        }
        curTable.cellDepth += 1;
      } else if (curTable.cellDepth > 0) {
        curTable.cellDepth -= 1;
        if (curTable.cellDepth === 0 && curTable.currentCellStart >= 0) {
          curTable.currentRow.cells.push(
            stripTags(src.slice(curTable.currentCellStart, tagStart))
          );
          curTable.currentCellStart = -1;
        }
      }
    }
  }

  while (tableStack.length > 0) {
    const tbl = tableStack.pop();
    finalizeRow(tbl, src.length);
    tbl.end = src.length;
    tbl.rawHtml = src.slice(tbl.start);
    completedTables.push(tbl);
  }

  return completedTables.sort((a, b) => a.start - b.start);
}

function extractTableRows(html) {
  const tables = extractTableObjects(html);
  const rows = [];
  for (const tbl of tables) {
    rows.push(...tbl.rows);
  }
  return rows;
}

function joinAttrValues(row) {
  const vals = [];
  for (const attrs of row.attrsList) {
    for (const v of Object.values(attrs)) {
      if (v) vals.push(v);
    }
  }
  return vals.join(" ");
}

export function extractActiveDotId(html) {
  const m =
    /<input\b[^>]*(?:id|name)=["']hdDotDKId["'][^>]*value=["']([^"']*)["']/i.exec(
      html
    ) ||
    /<input\b[^>]*value=["']([^"']*)["'][^>]*(?:id|name)=["']hdDotDKId["']/i.exec(
      html
    );
  return m ? m[1].trim() : "";
}

function parseDateTimeVn(str) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(
    String(str || "").trim()
  );
  if (!m) return null;
  const [, dd, mm, yyyy, hh = "00", mi = "00"] = m;
  return new Date(
    Number(yyyy),
    Number(mm) - 1,
    Number(dd),
    Number(hh),
    Number(mi)
  ).getTime();
}

export function parseSemestersHtml(html) {
  const ketQuaRe = /ketQuaDangKyView\s*\(\s*['"]?(\d+)['"]?/i;
  const rowItems = [];
  const seenIds = new Set();
  const now = Date.now();

  for (const row of extractTableRows(html)) {
    const attrsText = joinAttrValues(row);
    const m = ketQuaRe.exec(attrsText);
    if (!m) continue;
    const hocKyId = m[1];
    if (seenIds.has(hocKyId)) continue;
    seenIds.add(hocKyId);

    const cells = row.cells.filter((c) => c !== "");
    let code = "";
    let title = "";
    let startTime = "";
    let endTime = "";

    if (row.cells.length >= 3) {
      code = row.cells[1] || "";
      title = row.cells[2] || "";
      startTime = row.cells[3] || "";
      endTime = row.cells[4] || "";
    } else if (cells.length >= 2) {
      code = cells[0];
      title = cells[1];
    } else {
      title = row.rawText;
    }

    const startMs = parseDateTimeVn(startTime);
    const endMs = parseDateTimeVn(endTime);
    const isOpenNow =
      startMs !== null && endMs !== null && now >= startMs && now <= endMs;

    const shortTitle = title.length > 85 ? `${title.slice(0, 82)}...` : title;
    const timeSuffix =
      startTime && endTime ? ` (${startTime} - ${endTime})` : "";
    const label = code
      ? `[${code}] ${shortTitle}${timeSuffix}`
      : `${shortTitle || row.rawText}${timeSuffix}`;

    rowItems.push({
      hocKyId,
      code,
      title,
      startTime,
      endTime,
      isOpenNow,
      label,
      selected: false,
    });
  }

  if (rowItems.length > 0) {
    // Prefer an active regular registration period (non-AVNV/AVNC) if currently open
    const preferred =
      rowItems.find((it) => it.isOpenNow && !/avnv|avnc/i.test(it.code)) ||
      rowItems.find((it) => it.isOpenNow) ||
      rowItems[0];
    if (preferred) preferred.selected = true;
    return rowItems;
  }

  const selects = [];
  const selRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  let selMatch;
  while ((selMatch = selRe.exec(html)) !== null) {
    const attrs = parseAttributes(selMatch[1]);
    const body = selMatch[2];
    const isSemesterSelect =
      /hocky|hoc_ky|getdanhsachdotdk/i.test(
        `${attrs.id || ""} ${attrs.name || ""} ${attrs.onchange || ""}`
      );
    const options = [];
    const optRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
    let optMatch;
    while ((optMatch = optRe.exec(body)) !== null) {
      const optAttrs = parseAttributes(optMatch[1]);
      const hocKyId = (optAttrs.value || "").trim();
      const label = stripTags(optMatch[2]);
      if (!hocKyId) continue;
      options.push({
        hocKyId,
        label: label || hocKyId,
        selected: "selected" in optAttrs,
      });
    }
    if (options.length > 0) {
      selects.push({ isSemesterSelect, options });
    }
  }
  const preferred = selects.find((s) => s.isSemesterSelect);
  return preferred ? preferred.options : selects[0]?.options || [];
}

export function parseDotDkHtml(html) {
  const dotRe =
    /getLichDangKyByDotDKId\s*\(\s*[^,]+,\s*['"]?(\d+)['"]?\s*,\s*['"]?(\d+)['"]?\s*,\s*([^,]+?)\s*,\s*(['"][\s\S]*?['"]|[^)]*)\s*\)/g;
  const results = [];
  const seen = new Set();

  for (const row of extractTableRows(html)) {
    const attrsText = joinAttrValues(row);
    let m;
    while ((m = dotRe.exec(attrsText)) !== null) {
      const [, dotDKHocVienId, dotDKId, khongRaw, lyDoRaw] = m;
      const key = `${dotDKHocVienId}:${dotDKId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const khongNorm = khongRaw.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
      results.push({
        dotDKHocVienId,
        dotDKId,
        khongDangKyYN: ["true", "1", "yes"].includes(khongNorm),
        lyDo: cleanWs(lyDoRaw.trim().replace(/^['"]|['"]$/g, "")),
        label: row.rawText,
      });
    }
  }

  if (results.length === 0) {
    let m;
    while ((m = dotRe.exec(html)) !== null) {
      const [, dotDKHocVienId, dotDKId, khongRaw, lyDoRaw] = m;
      const key = `${dotDKHocVienId}:${dotDKId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const khongNorm = khongRaw.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
      results.push({
        dotDKHocVienId,
        dotDKId,
        khongDangKyYN: ["true", "1", "yes"].includes(khongNorm),
        lyDo: cleanWs(lyDoRaw.trim().replace(/^['"]|['"]$/g, "")),
        label: `Đợt ${dotDKId}`,
      });
    }
  }
  return results;
}

const COURSE_CODE_RE = /\b([A-Z]{2,5}\d{3,5})\b/;
const GROUP_CODE_RE = /\b((?:L|CC|DT|TN|CN|TT|CL|VP|A|B)\d{1,3}[A-Z0-9-]*)\b/;
const SLOT_FRACTION_RE = /(?<!\/)\b(\d{1,4})\s*\/\s*(\d{1,4})\b(?!\s*\/)/;

export function parseSearchCoursesHtml(html) {
  const searchRe = /getThongTinNhomLopMonHoc\s*\(\s*[^,]+,\s*['"]?(\d+)['"]?\s*\)/g;
  const results = [];
  const seenIds = new Set();

  for (const row of extractTableRows(html)) {
    const attrsText = joinAttrValues(row);
    const m = searchRe.exec(attrsText);
    searchRe.lastIndex = 0;
    if (!m) continue;
    const monHocId = m[1];
    if (seenIds.has(monHocId)) continue;
    seenIds.add(monHocId);

    let courseCode = "";
    let name = "";
    for (const cell of row.cells) {
      const codeMatch = COURSE_CODE_RE.exec(cell.toUpperCase());
      if (codeMatch && !courseCode) {
        courseCode = codeMatch[1];
        const rest = cleanWs(cell.toUpperCase().replace(courseCode, "")).replace(
          /^[-:\s]+/,
          ""
        );
        if (rest && !name) name = rest;
      } else if (cell && !name && !/^\d+$/.test(cell)) {
        name = cell;
      }
    }
    if (!courseCode) {
      const fallback = COURSE_CODE_RE.exec(row.rawText.toUpperCase());
      if (fallback) courseCode = fallback[1];
    }

    results.push({
      monHocId,
      courseCode,
      name: name || row.rawText,
      rawText: row.rawText,
    });
  }
  return results;
}

export function inferSessionsFromText(text) {
  const sessions = [];
  const normalized = String(text || "");
  const dayRe = /(?:Thứ\s*([2-7])|\bT([2-7])\b)/gi;
  const periodRe = /(?:Tiết|tiết|\bt)\s*([1-9]|1[0-6])\s*(?:-|–|->|đến)\s*([1-9]|1[0-6])/;
  const roomRe = /\b([A-Z]{1,2}\d-\d{3}[A-Z]?)\b/;

  const dayMatch = dayRe.exec(normalized);
  const periodMatch = periodRe.exec(normalized);
  if (dayMatch && periodMatch) {
    const day = Number(dayMatch[1] || dayMatch[2]);
    const start_period = Number(periodMatch[1]);
    const end_period = Number(periodMatch[2]);
    const roomMatch = roomRe.exec(normalized);
    if (start_period <= end_period) {
      sessions.push({
        day,
        start_period,
        end_period,
        weeks: [],
        room: roomMatch ? roomMatch[1] : "",
        kind: "LT",
      });
    }
  }
  return sessions;
}

export function parseNhomLopHtml(html) {
  const dkRe =
    /dangKyNhomLopMonHoc\s*\(\s*[^,]+,\s*['"]?(\d+)['"]?\s*,\s*['"]?(\d+)['"]?\s*\)/;
  const results = [];
  const seenNlmh = new Set();

  for (const tbl of extractTableObjects(html)) {
    for (let i = 0; i < tbl.rows.length; i += 1) {
      const row = tbl.rows[i];
      const attrsText = joinAttrValues(row);
      const dkMatch = dkRe.exec(attrsText);

      let groupCode = "";
      for (const cell of row.cells) {
        const stripped = cell.toUpperCase().replace(COURSE_CODE_RE, "");
        const gm = GROUP_CODE_RE.exec(stripped);
        if (gm) {
          groupCode = gm[1];
          break;
        }
      }
      if (!groupCode) {
        const gmAll = GROUP_CODE_RE.exec(
          row.rawText.toUpperCase().replace(COURSE_CODE_RE, "")
        );
        if (gmAll) groupCode = gmAll[1];
      }

      let enrolled = null;
      let capacity = null;
      let remaining = null;
      const slotMatch = SLOT_FRACTION_RE.exec(row.rawText);
      if (slotMatch) {
        const u = Number.parseInt(slotMatch[1], 10);
        const c = Number.parseInt(slotMatch[2], 10);
        if (c > 0) {
          enrolled = u;
          capacity = c;
          remaining = Math.max(0, c - u);
        }
      }

      let groupkem = "";
      for (const attrs of row.attrsList) {
        if (attrs.groupkem) {
          groupkem = attrs.groupkem.trim();
          break;
        }
      }

      let inferredSessions = [];
      const nextRow = tbl.rows[i + 1];
      if (nextRow && nextRow.childTables && nextRow.childTables.length > 0) {
        const parsedDetail = parseSessionsFromTableRows(nextRow.childTables[0].rows);
        inferredSessions = parsedDetail.sessions;
      }
      if (inferredSessions.length === 0) {
        inferredSessions = inferSessionsFromText(row.rawText);
      }

      if (dkMatch) {
        const nlmhId = dkMatch[1];
        const monHocId = dkMatch[2];
        if (seenNlmh.has(nlmhId)) continue;
        seenNlmh.add(nlmhId);
        results.push({
          nlmhId,
          monHocId,
          groupCode,
          enrolled,
          capacity,
          remaining,
          groupkem,
          rawText: row.rawText,
          inferredSessions,
        });
      } else if (groupCode && capacity !== null && capacity >= 5) {
        results.push({
          nlmhId: "",
          monHocId: "",
          groupCode,
          enrolled,
          capacity,
          remaining,
          groupkem,
          rawText: row.rawText,
          inferredSessions,
        });
      }
    }
  }

  return results;
}

function parsePeriodsCell(text) {
  const s = String(text || "").trim();
  if (!s || /^[\s-]+$/.test(s)) return null;

  const rangeMatch = /^(\d{1,2})\s*(?:-|–|->|đến)\s*(\d{1,2})$/.exec(s);
  if (rangeMatch) {
    const a = Number.parseInt(rangeMatch[1], 10);
    const b = Number.parseInt(rangeMatch[2], 10);
    if (a >= 1 && b >= a && b <= 16) return [a, b];
  }

  // HCMUT space-separated slot tokens, e.g. "- - - - - - - 8 9 10 - - - - - -"
  const sepNums = s
    .split(/[\s,|]+/)
    .map((t) => (/^\d{1,2}$/.test(t) ? Number.parseInt(t, 10) : NaN))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 16);
  if (sepNums.length > 0) {
    return [Math.min(...sepNums), Math.max(...sepNums)];
  }

  // Compact dash-slot mask format, e.g. "-234------------"
  if (s.length >= 8 && /^[0-9-]+$/.test(s) && s.includes("-")) {
    const active = [];
    for (let i = 0; i < s.length && i < 16; i += 1) {
      if (s[i] !== "-") active.push(i + 1);
    }
    if (active.length > 0) return [active[0], active[active.length - 1]];
  }

  if (/^[1-9]{2,5}$/.test(s)) {
    const digits = s.split("").map(Number);
    if (digits[0] <= digits[digits.length - 1]) {
      return [digits[0], digits[digits.length - 1]];
    }
  }

  return null;
}

function parseWeeksCell(text) {
  const s = String(text || "").trim();
  if (!s || /^[\s-]+$/.test(s)) return [];

  if (s.length >= 10 && /^[0-9-]+$/.test(s) && s.includes("-")) {
    const active = [];
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] !== "-") active.push(i + 1);
    }
    return active;
  }

  const out = [];
  for (const rawPart of s.split(/[,|;\s]+/)) {
    const part = rawPart.trim();
    if (!part) continue;
    const rangeM = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(part);
    if (rangeM) {
      const a = Number.parseInt(rangeM[1], 10);
      const b = Number.parseInt(rangeM[2], 10);
      if (a >= 1 && b >= a && b <= 53) {
        for (let w = a; w <= b; w += 1) out.push(w);
      }
    } else {
      const w = Number.parseInt(part, 10);
      if (Number.isInteger(w) && w >= 1 && w <= 53) out.push(w);
    }
  }
  return out;
}

function parseDayCell(text) {
  const s = String(text || "").normalize("NFC").trim();
  if (!s) return null;
  const m = /^(?:Thứ\s*|T\s*)?([2-7])$/i.exec(s);
  return m ? Number.parseInt(m[1], 10) : null;
}

function parseSessionsFromTableRows(rows) {
  let groupCol = -1;
  let dayCol = -1;
  let periodCol = -1;
  let roomCol = -1;
  let btCol = -1;
  let weeksCol = -1;

  for (const row of rows) {
    const isHeaderLike =
      row.hasHeaderTag ||
      /<th\b/i.test(row.rawHtml) ||
      row.cells.some((c) => /^(?:thứ|tiết|phòng|tuần|nhóm)/i.test(c.trim()));
    if (!isHeaderLike) continue;
    row.cells.forEach((cell, idx) => {
      const lc = cell.normalize("NFC").toLowerCase().trim();
      if (groupCol === -1 && /nhóm/.test(lc)) groupCol = idx;
      if (dayCol === -1 && /^thứ/.test(lc)) dayCol = idx;
      if (periodCol === -1 && /^tiết/.test(lc)) periodCol = idx;
      if (roomCol === -1 && /^phòng/.test(lc)) roomCol = idx;
      if (btCol === -1 && /bt\/tn|bt|thí nghiệm/.test(lc)) btCol = idx;
      if (weeksCol === -1 && /tuần/.test(lc)) weeksCol = idx;
    });
    if (dayCol !== -1 || periodCol !== -1) break;
  }

  let primaryGroupCode = "";
  const sessions = [];
  const roomRe = /\b([A-Z]{1,2}\d-[A-Z0-9]{2,6})\b/;

  for (const row of rows) {
    if (row.hasHeaderTag || /<th\b/i.test(row.rawHtml)) continue;
    if (row.cells.length === 0) continue;

    if (groupCol !== -1 && row.cells[groupCol]) {
      const gm = GROUP_CODE_RE.exec(row.cells[groupCol].toUpperCase());
      if (gm && !primaryGroupCode) primaryGroupCode = gm[1];
    } else if (!primaryGroupCode) {
      for (let idx = 0; idx < row.cells.length; idx += 1) {
        if (
          idx === dayCol ||
          idx === periodCol ||
          idx === roomCol ||
          idx === btCol ||
          idx === weeksCol
        ) {
          continue;
        }
        const up = row.cells[idx].toUpperCase().replace(COURSE_CODE_RE, "").trim();
        if (/^[A-Z]{1,2}\d{1,2}-[A-Z0-9]{2,}$/.test(up)) continue;
        const gm = GROUP_CODE_RE.exec(up);
        if (gm) {
          primaryGroupCode = gm[1];
          break;
        }
      }
    }

    let day = dayCol !== -1 ? parseDayCell(row.cells[dayCol]) : null;
    if (day === null) {
      for (const cell of row.cells) {
        const d = parseDayCell(cell);
        if (d !== null) {
          day = d;
          break;
        }
      }
    }

    let periodRange = periodCol !== -1 ? parsePeriodsCell(row.cells[periodCol]) : null;
    if (!periodRange) {
      for (const cell of row.cells) {
        if (
          /tiết/i.test(cell) ||
          /^\d{1,2}\s*-\s*\d{1,2}$/.test(cell) ||
          (cell.length >= 8 && /^[0-9\s-]+$/.test(cell))
        ) {
          const pr = parsePeriodsCell(cell.replace(/tiết/i, "").trim());
          if (pr) {
            periodRange = pr;
            break;
          }
        }
      }
    }

    if (day !== null && periodRange) {
      let room = roomCol !== -1 ? (row.cells[roomCol] || "").trim() : "";
      if (room === "--" || room === "-") room = "";
      if (!room) {
        const rm = roomRe.exec(row.rawText);
        if (rm) room = rm[1];
      }
      const weeks = weeksCol !== -1 ? parseWeeksCell(row.cells[weeksCol]) : [];
      const btVal = btCol !== -1 ? (row.cells[btCol] || "").trim() : "";
      const kind = /\btn\b|thí nghiệm/i.test(`${btVal} ${row.rawText}`)
        ? "TN"
        : btVal || /\bbt\b|bài tập/i.test(row.rawText)
          ? "BT"
          : "LT";

      sessions.push({
        day,
        start_period: periodRange[0],
        end_period: periodRange[1],
        weeks,
        room,
        kind,
      });
    }
  }

  return { groupCode: primaryGroupCode, sessions };
}

export function parseKetQuaHtml(html) {
  const xoaRe =
    /xoaKetQuaDangKy\s*\(\s*['"]?(\d+)['"]?\s*,\s*['"]([^'"]+)['"]\s*\)/g;
  const hieuChinhRe = /hieuChinhKetQuaDangKyForm\s*\(\s*['"]?(\d+)['"]?\s*\)/;

  const panelSplitRe = /<div\b[^>]*class=["'][^"']*panel-default[^"']*["'][^>]*>/i;
  if (panelSplitRe.test(html)) {
    const chunks = html.split(panelSplitRe).slice(1);
    const results = [];
    const seenKeys = new Set();

    for (const chunk of chunks) {
      const xoaMatch = /xoaKetQuaDangKy\s*\(\s*['"]?(\d+)['"]?\s*,\s*['"]([^'"]+)['"]\s*\)/.exec(
        chunk
      );
      const hcMatch = hieuChinhRe.exec(chunk);
      const ketquaId = (xoaMatch?.[1] || hcMatch?.[1] || "").trim();

      const anchorMatch =
        /<a\b[^>]*hieuChinhKetQuaDangKyForm[^>]*>([\s\S]*?)<\/a>/i.exec(chunk) ||
        /<h4\b[^>]*panel-title[^>]*>([\s\S]*?)<\/h4>/i.exec(chunk);
      const titleText = anchorMatch ? stripTags(anchorMatch[1]) : "";

      let courseCode = xoaMatch ? xoaMatch[2].trim().toUpperCase() : "";
      if (!courseCode) {
        const cm = COURSE_CODE_RE.exec(titleText.toUpperCase());
        if (cm) courseCode = cm[1];
      }
      if (!courseCode) {
        const cmAll = COURSE_CODE_RE.exec(stripTags(chunk).toUpperCase());
        if (cmAll) courseCode = cmAll[1];
      }
      if (!courseCode) continue;

      const dedupeKey = ketquaId || courseCode;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      let name = titleText;
      if (name) {
        name = cleanWs(name.replace(new RegExp(`^.*?${courseCode}\\s*-?\\s*`, "i"), ""));
        name = cleanWs(name.replace(/\s+\d+(?:\.\d+)?\s*$/, ""));
      }

      const bodyIdx = chunk.search(/class=["'][^"']*panel-body/i);
      const headingHtml = bodyIdx >= 0 ? chunk.slice(0, bodyIdx) : chunk;
      const creditMatch =
        /<div\b[^>]*col-md-8[^>]*>[\s\S]*?<\/div>\s*<div\b[^>]*col-md-1[^>]*>\s*(\d+(?:\.\d+)?)\s*<\/div>/i.exec(
          headingHtml
        );
      const credits = creditMatch ? Number.parseFloat(creditMatch[1]) : null;

      const tableHtml = bodyIdx >= 0 ? chunk.slice(bodyIdx) : chunk;
      const tables = extractTableObjects(tableHtml);

      // Outer summary table (has Nhóm lớp) vs nested schedule tables (has Thứ, Tiết, Tuần học)
      let groupCode = "";
      const sessions = [];

      for (const tbl of tables) {
        const isScheduleTable = tbl.rows.some((r) =>
          r.cells.some((c) => /^thứ$/i.test(c.normalize("NFC").trim())) &&
          r.cells.some((c) => /^tiết$/i.test(c.normalize("NFC").trim()))
        );
        if (isScheduleTable) {
          const parsed = parseSessionsFromTableRows(tbl.rows);
          sessions.push(...parsed.sessions);
          if (!groupCode && parsed.groupCode) groupCode = parsed.groupCode;
        } else {
          const parsedOuter = parseSessionsFromTableRows(tbl.rows);
          if (!groupCode && parsedOuter.groupCode) groupCode = parsedOuter.groupCode;
          if (parsedOuter.sessions.length > 0 && sessions.length === 0) {
            sessions.push(...parsedOuter.sessions);
          }
        }
      }

      results.push({
        ketquaId,
        canDrop: Boolean(xoaMatch),
        courseCode,
        name,
        credits,
        groupCode,
        sessions,
        rawText: stripTags(chunk),
      });
    }
    return results;
  }

  const results = [];
  const seen = new Set();

  for (const row of extractTableRows(html)) {
    const attrsText = joinAttrValues(row);
    let m;
    while ((m = xoaRe.exec(attrsText)) !== null) {
      const [, ketquaId, courseCode] = m;
      if (seen.has(ketquaId)) continue;
      seen.add(ketquaId);
      results.push({
        ketquaId,
        canDrop: true,
        courseCode: courseCode.trim().toUpperCase(),
        name: "",
        groupCode: "",
        sessions: [],
        rawText: row.rawText,
      });
    }
  }

  if (results.length === 0) {
    let m;
    while ((m = xoaRe.exec(html)) !== null) {
      const [, ketquaId, courseCode] = m;
      if (seen.has(ketquaId)) continue;
      seen.add(ketquaId);
      results.push({
        ketquaId,
        canDrop: true,
        courseCode: courseCode.trim().toUpperCase(),
        name: "",
        groupCode: "",
        sessions: [],
        rawText: "",
      });
    }
  }

  return results;
}

function parseJsonOrHtmlResult(raw, defaultHtmlMessage) {
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === "object") {
      const code = String(obj.code || "").toUpperCase();
      const message = stripTags(String(obj.msg || ""));
      return { ok: code !== "ERROR", code, message, raw };
    }
  } catch {
    // HTML response
  }
  return { ok: true, code: "HTML", message: defaultHtmlMessage, raw };
}

export class MyBKApiClient {
  constructor({
    fetchFn = (...args) => globalThis.fetch(...args),
    timeoutMs = 15000,
  } = {}) {
    this.fetchFn = fetchFn;
    this.timeoutMs = timeoutMs;
  }

  async _request(endpoint, { method = "POST", body = "" } = {}) {
    const url = `${BASE_URL}${endpoint}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    const headers = {
      "X-Requested-With": "XMLHttpRequest",
    };
    if (method === "POST") {
      headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
    }

    let resp;
    try {
      resp = await this.fetchFn(url, {
        method,
        credentials: "include",
        redirect: "manual",
        headers,
        body: method === "POST" ? body : undefined,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.type === "opaqueredirect" || resp.status === 0) {
      throw new SessionExpiredError(
        "Phiên đăng nhập MyBK đã hết hạn (chuyển hướng sang trang đăng nhập)."
      );
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers?.get?.("Location") || "";
      if (/sso\.hcmut\.edu\.vn|cas\/login|logout/i.test(loc)) {
        throw new SessionExpiredError(`Hết phiên đăng nhập (redirect ${loc}).`);
      }
      throw new MyBKError(`Redirect bất thường (${resp.status})`, resp.status);
    }

    if (resp.status === 401 || resp.status === 403) {
      throw new SessionExpiredError(`Không có quyền hoặc hết phiên (${resp.status}).`);
    }

    if (!resp.ok) {
      throw new MyBKError(`Lỗi máy chủ MyBK (HTTP ${resp.status})`, resp.status);
    }

    const text = await resp.text();
    const lower = text.toLowerCase();
    if (LOGIN_MARKERS.some((marker) => lower.includes(marker))) {
      throw new SessionExpiredError(
        "Phiên đăng nhập MyBK đã hết hạn (nhận về trang CAS SSO)."
      );
    }
    return text;
  }

  async fetchFormPage() {
    const rawHtml = await this._request("dangKyMonHocForm.action", {
      method: "GET",
    });
    return {
      semesters: parseSemestersHtml(rawHtml),
      activeDotId: extractActiveDotId(rawHtml),
      rawHtml,
    };
  }

  async checkSession() {
    await this.fetchFormPage();
    return true;
  }

  async getDanhSachDotDK(hocKyId) {
    const html = await this._request("getDanhSachDotDK.action", {
      method: "POST",
      body: `hocKyId=${encodeURIComponent(String(hocKyId))}`,
    });
    return parseDotDkHtml(html);
  }

  async ketQuaDangKyView(hocKyId) {
    const rawHtml = await this._request("ketQuaDangKyView.action", {
      method: "POST",
      body: `hocKyId=${encodeURIComponent(String(hocKyId))}`,
    });
    return {
      rawHtml,
      registeredCourses: parseKetQuaHtml(rawHtml),
    };
  }

  async selectDotDK(dotDKId, dotDKHocVienId) {
    const raw = await this._request("getLichDangKy.action", {
      method: "POST",
      body: `dotDKId=${encodeURIComponent(String(dotDKId))}&dotDKHocVienId=${encodeURIComponent(
        String(dotDKHocVienId)
      )}`,
    });
    return parseJsonOrHtmlResult(raw, "Đã kích hoạt đợt đăng ký.");
  }

  async getDanhSachMonHocDangKy(dotDKId) {
    const rawHtml = await this._request("getDanhSachMonHocDangKy.action", {
      method: "POST",
      body: `dotDKId=${encodeURIComponent(String(dotDKId))}`,
    });
    return {
      rawHtml,
      courses: parseSearchCoursesHtml(rawHtml),
    };
  }

  async getThoiKhoaBieuDuKien() {
    return this._request("thoiKhoaBieuDuKienHocVien.action", {
      method: "POST",
      body: "",
    });
  }

  async searchMonHoc(msmh) {
    const html = await this._request("searchMonHocDangKy.action", {
      method: "POST",
      body: `msmh=${encodeURIComponent(String(msmh).trim())}`,
    });
    return parseSearchCoursesHtml(html);
  }

  async getNhomLop(monHocId) {
    const html = await this._request("getThongTinNhomLopMonHoc.action", {
      method: "POST",
      body: `monHocId=${encodeURIComponent(String(monHocId))}`,
    });
    return parseNhomLopHtml(html);
  }

  async dangKy(nlmhId) {
    const raw = await this._request("dangKy.action", {
      method: "POST",
      body: `NLMHId=${encodeURIComponent(String(nlmhId))}`,
    });
    const res = parseJsonOrHtmlResult(raw, "");
    if (res.code === "HTML") {
      return {
        ok: false,
        code: "UNEXPECTED_HTML",
        message: "Phản hồi đăng ký không phải JSON hợp lệ.",
        raw,
      };
    }
    return res;
  }

  async getKetQuaDangKy() {
    const raw = await this._request("getKetQuaDangKy.action", {
      method: "POST",
      body: "",
    });
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") {
        const code = String(obj.code || "").toUpperCase();
        const msg = stripTags(String(obj.msg || ""));
        if (code === "ERROR") {
          throw new MyBKError(msg || "Lỗi khi lấy kết quả đăng ký.");
        }
        return [];
      }
    } catch (err) {
      if (err instanceof MyBKError) throw err;
    }
    return parseKetQuaHtml(raw);
  }

  async xoaKetQuaDangKy(ketquaId) {
    const raw = await this._request("xoaKetQuaDangKy.action", {
      method: "POST",
      body: `ketquaId=${encodeURIComponent(String(ketquaId))}`,
    });
    return parseJsonOrHtmlResult(raw, "Đã hủy đăng ký môn học.");
  }

  async xacNhanKetQua() {
    const raw = await this._request("xacNhanKetQuaDangKy.action", {
      method: "POST",
      body: "",
    });
    return parseJsonOrHtmlResult(raw, "Kết quả đăng ký đã được xác nhận.");
  }
}
