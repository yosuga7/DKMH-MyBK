/**
 * Google Calendar event builder, official 11-color palette, OAuth sign-in,
 * RFC 5545 (.ics) generator, and Google Calendar API v3 sync.
 * Pure ES module with zero browser globals so it works identically in extensions and Node.js.
 */

const GOOGLE_CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const GOOGLE_USERINFO_API = "https://www.googleapis.com/oauth2/v2/userinfo";

/**
 * Optional built-in OAuth Client ID for published extensions so end users do not
 * need to create their own Google Cloud project. Users can still override it in UI.
 */
export const DEFAULT_GOOGLE_CLIENT_ID =
  "889874793461-fl76iaqee92jrqd0khg2nt660ed3rlp1.apps.googleusercontent.com";

export const GOOGLE_CALENDAR_COLORS = [
  { id: "1", name: "Lavender (Tím nhạt)", hex: "#7986cb", textHex: "#0b1220" },
  { id: "2", name: "Sage (Xanh lá)", hex: "#33b679", textHex: "#0b1220" },
  { id: "3", name: "Grape (Tím đậm)", hex: "#8e24aa", textHex: "#ffffff" },
  { id: "4", name: "Flamingo (Hồng)", hex: "#e67c73", textHex: "#0b1220" },
  { id: "5", name: "Banana (Vàng)", hex: "#f6bf26", textHex: "#0b1220" },
  { id: "6", name: "Tangerine (Cam)", hex: "#f4511e", textHex: "#ffffff" },
  { id: "7", name: "Peacock (Xanh dương)", hex: "#039be5", textHex: "#0b1220" },
  { id: "8", name: "Graphite (Xám)", hex: "#616161", textHex: "#ffffff" },
  { id: "9", name: "Blueberry (Chàm)", hex: "#3f51b5", textHex: "#ffffff" },
  { id: "10", name: "Basil (Xanh rêu)", hex: "#0b8043", textHex: "#ffffff" },
  { id: "11", name: "Tomato (Đỏ)", hex: "#d50000", textHex: "#ffffff" },
];

const DISTINCT_PALETTE_ORDER = ["7", "2", "5", "3", "6", "4", "9", "10", "1", "11", "8"];

function isValidColorId(id) {
  return GOOGLE_CALENDAR_COLORS.some((c) => c.id === String(id || ""));
}

export function getCourseColorInfo(colorId) {
  return (
    GOOGLE_CALENDAR_COLORS.find((c) => c.id === String(colorId || "")) ||
    GOOGLE_CALENDAR_COLORS[6]
  );
}

export function getCourseColorHex(colorId) {
  return getCourseColorInfo(colorId).hex;
}

export function assignDistinctCourseColors(courses) {
  let idx = 0;
  for (const course of courses || []) {
    if (!course) continue;
    course.calendar_color_id =
      DISTINCT_PALETTE_ORDER[idx % DISTINCT_PALETTE_ORDER.length];
    idx += 1;
  }
  return courses;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function addUtcDays(utcDate, days) {
  return new Date(utcDate.getTime() + days * 86400000);
}

function formatUtcYmd(utcDate) {
  return `${utcDate.getUTCFullYear()}-${pad2(utcDate.getUTCMonth() + 1)}-${pad2(
    utcDate.getUTCDate()
  )}`;
}

function formatUtcYmdCompact(utcDate) {
  return `${utcDate.getUTCFullYear()}${pad2(utcDate.getUTCMonth() + 1)}${pad2(
    utcDate.getUTCDate()
  )}`;
}

export function periodToTime(startPeriod, endPeriod) {
  const s = Math.max(1, Math.min(16, Number(startPeriod) || 1));
  const e = Math.max(s, Math.min(16, Number(endPeriod) || s));
  return {
    startHour: s + 5,
    startMin: 0,
    endHour: e + 5,
    endMin: 50,
  };
}

export function splitContiguousWeeks(weeks) {
  if (!Array.isArray(weeks) || weeks.length === 0) {
    return [[1, 15]];
  }
  const sorted = [
    ...new Set(weeks.map(Number).filter((w) => Number.isInteger(w) && w >= 1)),
  ].sort((a, b) => a - b);
  if (sorted.length === 0) return [[1, 15]];

  const ranges = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push([start, end]);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push([start, end]);
  return ranges;
}

export function snapToMonday(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
  const base = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    : new Date(
        Date.UTC(
          new Date().getUTCFullYear(),
          new Date().getUTCMonth(),
          new Date().getUTCDate()
        )
      );
  const dow = base.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diff = dow === 0 ? -6 : 1 - dow;
  return addUtcDays(base, diff);
}

export function suggestCalendarName(periodCode = "") {
  const m = /(\d{2})(\d)/.exec(String(periodCode || "").toUpperCase());
  if (m) return `SV${m[1]}${m[2]}`;
  return "MyBK_TKB";
}

export function buildCalendarEvents(
  items,
  { semesterWeek1Monday, calendarName = "MyBK_TKB" } = {}
) {
  const week1Monday = snapToMonday(semesterWeek1Monday);
  const events = [];
  const colorCache = new Map();
  let nextIdx = 0;

  for (const item of items || []) {
    const courseCode = String(item.course_code || "").trim().toUpperCase();
    const courseName = String(item.course_name || item.name || "").trim();
    const summary =
      courseName && courseName.toUpperCase() !== courseCode
        ? courseName
        : courseCode;
    const groupCode = String(item.group_code || "").trim();
    const creditsVal =
      item.credits !== null && item.credits !== undefined && item.credits !== ""
        ? item.credits
        : 0;
    const tuitionVal =
      item.tuition_credits !== null &&
      item.tuition_credits !== undefined &&
      item.tuition_credits !== ""
        ? item.tuition_credits
        : creditsVal;

    let colorId;
    if (isValidColorId(item.calendar_color_id)) {
      colorId = String(item.calendar_color_id);
      colorCache.set(courseCode, colorId);
    } else if (colorCache.has(courseCode)) {
      colorId = colorCache.get(courseCode);
    } else {
      colorId = DISTINCT_PALETTE_ORDER[nextIdx % DISTINCT_PALETTE_ORDER.length];
      colorCache.set(courseCode, colorId);
      nextIdx += 1;
    }
    const colorHex = getCourseColorHex(colorId);

    const description = [
      `mã môn học: ${courseCode}`,
      `tín chỉ: ${creditsVal}`,
      `tín chỉ học phí: ${tuitionVal}`,
      `nhóm tổ: ${groupCode}`,
    ].join("\n");

    for (const sess of item.sessions || []) {
      const day = Number(sess.day);
      if (!Number.isInteger(day) || day < 2 || day > 7) continue;

      const dayOffset = day - 2;
      const times = periodToTime(sess.start_period, sess.end_period);
      const startTimeStr = `${pad2(times.startHour)}:${pad2(times.startMin)}:00`;
      const endTimeStr = `${pad2(times.endHour)}:${pad2(times.endMin)}:00`;
      const startTimeCompact = `${pad2(times.startHour)}${pad2(times.startMin)}00`;
      const endTimeCompact = `${pad2(times.endHour)}${pad2(times.endMin)}00`;

      const weekRanges = splitContiguousWeeks(sess.weeks);
      for (const [wStart, wEnd] of weekRanges) {
        const startDate = addUtcDays(week1Monday, (wStart - 1) * 7 + dayOffset);
        const endDate = addUtcDays(week1Monday, (wEnd - 1) * 7 + dayOffset);
        const startYmd = formatUtcYmd(startDate);
        const startCompact = formatUtcYmdCompact(startDate);
        const endCompact = formatUtcYmdCompact(endDate);

        // 23:59:59 in Asia/Ho_Chi_Minh (+07:00) == 16:59:59Z
        const rrule =
          wEnd > wStart ? `RRULE:FREQ=WEEKLY;UNTIL=${endCompact}T165959Z` : null;

        events.push({
          uid: `${courseCode}-${groupCode || "N"}-d${day}-p${sess.start_period}-${sess.end_period}-w${wStart}-${wEnd}@mybk-helper`,
          calendarName,
          courseCode,
          summary,
          location: String(sess.room || "").trim(),
          description,
          colorId,
          colorHex,
          startDateTime: `${startYmd}T${startTimeStr}+07:00`,
          endDateTime: `${startYmd}T${endTimeStr}+07:00`,
          icsStart: `${startCompact}T${startTimeCompact}`,
          icsEnd: `${startCompact}T${endTimeCompact}`,
          rrule,
        });
      }
    }
  }

  return events;
}

function escapeIcsText(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

export function generateIcsContent(events, calendarName = "MyBK_TKB") {
  const nowUtc = new Date();
  const dtStamp = `${nowUtc.getUTCFullYear()}${pad2(
    nowUtc.getUTCMonth() + 1
  )}${pad2(nowUtc.getUTCDate())}T${pad2(nowUtc.getUTCHours())}${pad2(
    nowUtc.getUTCMinutes()
  )}${pad2(nowUtc.getUTCSeconds())}Z`;

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MyBK DKMH Helper//VN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    "X-WR-TIMEZONE:Asia/Ho_Chi_Minh",
    "BEGIN:VTIMEZONE",
    "TZID:Asia/Ho_Chi_Minh",
    "BEGIN:STANDARD",
    "TZOFFSETFROM:+0700",
    "TZOFFSETTO:+0700",
    "TZNAME:+07",
    "DTSTART:19700101T000000",
    "END:STANDARD",
    "END:VTIMEZONE",
  ];

  for (const ev of events || []) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${ev.uid}`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;TZID=Asia/Ho_Chi_Minh:${ev.icsStart}`);
    lines.push(`DTEND;TZID=Asia/Ho_Chi_Minh:${ev.icsEnd}`);
    if (ev.rrule) {
      lines.push(ev.rrule);
    }
    lines.push(`SUMMARY:${escapeIcsText(ev.summary)}`);
    if (ev.location) {
      lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    }
    if (ev.colorHex) {
      lines.push(`COLOR:${ev.colorHex}`);
    }
    lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

export function buildGoogleOAuthUrl({ clientId, redirectUri }) {
  const params = new URLSearchParams({
    client_id: clientId.trim(),
    redirect_uri: redirectUri,
    response_type: "token",
    scope: [
      "https://www.googleapis.com/auth/calendar",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
    ].join(" "),
    include_granted_scopes: "true",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export function extractAuthFromRedirect(redirectUrl) {
  const urlStr = String(redirectUrl || "");
  const hashIdx = urlStr.indexOf("#");
  const queryIdx = urlStr.indexOf("?");
  const hashParams =
    hashIdx !== -1 ? new URLSearchParams(urlStr.slice(hashIdx + 1)) : null;
  const queryPart =
    queryIdx !== -1
      ? urlStr.slice(queryIdx + 1, hashIdx > queryIdx ? hashIdx : undefined)
      : "";
  const queryParams = queryPart ? new URLSearchParams(queryPart) : null;

  const error =
    hashParams?.get("error") || queryParams?.get("error") || "";
  const accessToken = hashParams?.get("access_token") || "";
  const expiresInSec =
    Number.parseInt(hashParams?.get("expires_in") || "3600", 10) || 3600;
  return { accessToken, expiresInSec, error };
}

export function extractAccessTokenFromRedirect(redirectUrl) {
  return extractAuthFromRedirect(redirectUrl).accessToken;
}

export async function fetchGoogleUserInfo({
  accessToken,
  fetchFn = (...args) => globalThis.fetch(...args),
}) {
  if (!accessToken) throw new Error("Thiếu Access Token Google.");
  const resp = await fetchFn(GOOGLE_USERINFO_API, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) {
    throw new Error(`Không lấy được thông tin tài khoản Google (HTTP ${resp.status}).`);
  }
  const data = await resp.json();
  return {
    email: data.email || "",
    name: data.name || data.email || "",
    picture: data.picture || "",
  };
}

function defaultSleep(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

async function parseGoogleError(resp) {
  let raw = "";
  let data = null;
  try {
    if (typeof resp?.text === "function") {
      raw = await resp.text();
      if (raw) {
        try {
          data = JSON.parse(raw);
        } catch {
          data = null;
        }
      }
    } else if (typeof resp?.json === "function") {
      data = await resp.json();
    }
  } catch {
    data = null;
  }
  const reason =
    data?.error?.errors?.[0]?.reason ||
    data?.error?.status ||
    (typeof data?.error === "string" ? data.error : "") ||
    "";
  const message =
    data?.error?.message ||
    data?.error?.errors?.[0]?.message ||
    data?.error_description ||
    (raw ? raw.slice(0, 200) : "");
  return { reason: String(reason || ""), message: String(message || "") };
}

function isRetryableGoogleError(status, reason) {
  if (status === 429 || status >= 500) return true;
  if (status === 403) {
    return !reason || /rateLimit|userRateLimit|quota|usageLimit/i.test(reason);
  }
  return false;
}

function formatGoogleHttpError(context, status, { reason, message }) {
  const details = [reason, message].filter(Boolean).join(": ");
  return details
    ? `${context} (HTTP ${status} - ${details}).`
    : `${context} (HTTP ${status}).`;
}

async function googleFetchWithRetry(
  fetchFn,
  url,
  opts,
  {
    sleepFn = defaultSleep,
    maxRetries = 4,
    context = "Google Calendar API",
    allowStatuses = [],
  } = {}
) {
  const allowed = new Set(allowStatuses);
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const resp = await fetchFn(url, opts);
    if (resp.ok || allowed.has(resp.status)) {
      return resp;
    }
    const errInfo = await parseGoogleError(resp);
    if (attempt < maxRetries && isRetryableGoogleError(resp.status, errInfo.reason)) {
      const delayMs = 1000 * 2 ** attempt;
      await sleepFn(delayMs);
      continue;
    }
    throw new Error(formatGoogleHttpError(context, resp.status, errInfo));
  }
}

export async function clearCalendarEvents({
  accessToken,
  calendarId,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleepFn = defaultSleep,
  writeDelayMs = 180,
  onProgress = () => {},
}) {
  if (!accessToken) {
    throw new Error("Thiếu Access Token Google.");
  }
  if (!calendarId) {
    throw new Error("Thiếu ID lịch Google để dọn sự kiện.");
  }
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };

  const eventIds = [];
  let pageToken = "";
  do {
    const pageQuery = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const resp = await googleFetchWithRetry(
      fetchFn,
      `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(
        calendarId
      )}/events?maxResults=250&singleEvents=false${pageQuery}`,
      {
        method: "GET",
        headers: authHeaders,
      },
      {
        sleepFn,
        context: "Không đọc được danh sách sự kiện trên lịch Google",
      }
    );
    const data = await resp.json();
    for (const ev of data.items || []) {
      if (ev?.id) eventIds.push(ev.id);
    }
    pageToken = data.nextPageToken || "";
  } while (pageToken);

  let deletedCount = 0;
  for (let i = 0; i < eventIds.length; i += 1) {
    const id = eventIds[i];
    await googleFetchWithRetry(
      fetchFn,
      `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(
        calendarId
      )}/events/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: authHeaders,
      },
      {
        sleepFn,
        context: `Không xóa được sự kiện cũ "${id}"`,
        allowStatuses: [404, 410],
      }
    );
    deletedCount += 1;
    onProgress(deletedCount, eventIds.length);
    if (writeDelayMs > 0) {
      await sleepFn(writeDelayMs);
    }
  }
  return { deletedCount };
}

function isMyBKEvent(ev, targetCodeSet) {
  const uid = String(ev?.iCalUID || "");
  const desc = String(ev?.description || "").normalize("NFC");
  const hasMyBKFields = /mã môn học:\s*([A-Z0-9]+)/i.exec(desc);
  const hasGroupField = /nhóm tổ:/i.test(desc);

  if (uid.endsWith("@mybk-helper")) {
    if (targetCodeSet.size === 0) return true;
    if (hasMyBKFields && targetCodeSet.has(hasMyBKFields[1].toUpperCase())) return true;
    const uidPrefix = uid.split("-")[0]?.toUpperCase();
    return Boolean(uidPrefix && targetCodeSet.has(uidPrefix));
  }

  if (hasMyBKFields && hasGroupField) {
    if (targetCodeSet.size === 0) return true;
    return targetCodeSet.has(hasMyBKFields[1].toUpperCase());
  }
  return false;
}

export async function cleanupPrimaryMyBKEvents({
  accessToken,
  courseCodes = [],
  fetchFn = (...args) => globalThis.fetch(...args),
  sleepFn = defaultSleep,
  writeDelayMs = 180,
  onProgress = () => {},
}) {
  if (!accessToken) {
    throw new Error("Thiếu Access Token Google.");
  }
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
  const targetCodeSet = new Set(
    (courseCodes || []).map((c) => String(c || "").trim().toUpperCase()).filter(Boolean)
  );

  const matchedIds = [];
  let pageToken = "";
  do {
    const pageQuery = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const resp = await googleFetchWithRetry(
      fetchFn,
      `${GOOGLE_CALENDAR_API}/calendars/primary/events?maxResults=250&singleEvents=false${pageQuery}`,
      {
        method: "GET",
        headers: authHeaders,
      },
      {
        sleepFn,
        context: "Không đọc được lịch chính Google",
      }
    );
    const data = await resp.json();
    for (const ev of data.items || []) {
      if (ev?.id && isMyBKEvent(ev, targetCodeSet)) {
        matchedIds.push(ev.id);
      }
    }
    pageToken = data.nextPageToken || "";
  } while (pageToken);

  let deletedCount = 0;
  for (let i = 0; i < matchedIds.length; i += 1) {
    const id = matchedIds[i];
    await googleFetchWithRetry(
      fetchFn,
      `${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: authHeaders,
      },
      {
        sleepFn,
        context: `Không xóa được sự kiện trùng trên lịch chính "${id}"`,
        allowStatuses: [404, 410],
      }
    );
    deletedCount += 1;
    onProgress(deletedCount, matchedIds.length);
    if (writeDelayMs > 0) {
      await sleepFn(writeDelayMs);
    }
  }
  return { deletedCount };
}

export async function syncEventsToGoogleCalendar({
  accessToken,
  calendarName = "MyBK_TKB",
  events = [],
  replaceExisting = false,
  cleanPrimaryDuplicates = true,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleepFn = defaultSleep,
  writeDelayMs = 180,
  onProgress = () => {},
}) {
  if (!accessToken) {
    throw new Error("Thiếu Access Token Google.");
  }
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };

  // 1. Find existing calendars with the same summary
  const listResp = await googleFetchWithRetry(
    fetchFn,
    `${GOOGLE_CALENDAR_API}/users/me/calendarList`,
    {
      method: "GET",
      headers: authHeaders,
    },
    {
      sleepFn,
      context: "Không đọc được danh sách lịch Google",
    }
  );
  const listData = await listResp.json();
  const matchingCals = (listData.items || []).filter((c) => c.summary === calendarName);
  let calendar = matchingCals[0] || null;

  // Reuse the primary match (clearing its events instead of deleting/recreating the secondary calendar),
  // and delete only extra duplicate secondary calendars. Never delete a user's primary Google calendar.
  if (matchingCals.length > 0 && replaceExisting) {
    if (!calendar.primary) {
      await clearCalendarEvents({
        accessToken,
        calendarId: calendar.id,
        fetchFn,
        sleepFn,
        writeDelayMs,
      });
    }
    for (const extraCal of matchingCals.slice(1)) {
      if (extraCal.primary) continue;
      await googleFetchWithRetry(
        fetchFn,
        `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(extraCal.id)}`,
        {
          method: "DELETE",
          headers: authHeaders,
        },
        {
          sleepFn,
          context: `Không xóa được lịch trùng "${calendarName}"`,
          allowStatuses: [404, 410],
        }
      );
      if (writeDelayMs > 0) {
        await sleepFn(writeDelayMs);
      }
    }
  }

  let cleanedPrimaryCount = 0;
  if (replaceExisting && cleanPrimaryDuplicates) {
    const uniqueCourseCodes = [
      ...new Set((events || []).map((ev) => ev.courseCode).filter(Boolean)),
    ];
    const cleanRes = await cleanupPrimaryMyBKEvents({
      accessToken,
      courseCodes: uniqueCourseCodes,
      fetchFn,
      sleepFn,
      writeDelayMs,
    });
    cleanedPrimaryCount = cleanRes.deletedCount;
  }

  if (!calendar) {
    const createResp = await googleFetchWithRetry(
      fetchFn,
      `${GOOGLE_CALENDAR_API}/calendars`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          summary: calendarName,
          timeZone: "Asia/Ho_Chi_Minh",
        }),
      },
      {
        sleepFn,
        context: `Không tạo được lịch "${calendarName}"`,
      }
    );
    calendar = await createResp.json();
  }

  // 2. Insert all colored events into that calendar with rate-limit pacing
  let createdCount = 0;
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    const body = {
      summary: ev.summary,
      location: ev.location,
      description: ev.description,
      colorId: ev.colorId,
      start: {
        dateTime: ev.startDateTime,
        timeZone: "Asia/Ho_Chi_Minh",
      },
      end: {
        dateTime: ev.endDateTime,
        timeZone: "Asia/Ho_Chi_Minh",
      },
    };
    if (ev.rrule) {
      body.recurrence = [ev.rrule];
    }

    await googleFetchWithRetry(
      fetchFn,
      `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendar.id)}/events`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify(body),
      },
      {
        sleepFn,
        context: `Lỗi tạo sự kiện "${ev.summary}"`,
      }
    );
    createdCount += 1;
    onProgress(createdCount, events.length);
    if (writeDelayMs > 0 && i < events.length - 1) {
      await sleepFn(writeDelayMs);
    }
  }

  return {
    calendarId: calendar.id,
    calendarName: calendar.summary || calendarName,
    createdCount,
    cleanedPrimaryCount,
  };
}
