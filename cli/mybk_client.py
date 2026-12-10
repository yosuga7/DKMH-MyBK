"""HTTP client and HTML/JSON parsers for HCMUT MyBK DKMH (.action endpoints)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

import requests

BASE_URL = "https://mybk.hcmut.edu.vn/dkmh/"
REFERER_URL = f"{BASE_URL}dangKyMonHocForm.action"

LOGIN_MARKERS = (
    "sso.hcmut.edu.vn",
    "cas/login",
    "j_spring_security_check",
    'id="fm1"',
    "id='fm1'",
)

_DOT_DK_RE = re.compile(
    r"getLichDangKyByDotDKId\s*\(\s*[^,]+,\s*['\"]?(\d+)['\"]?\s*,\s*['\"]?(\d+)['\"]?\s*,\s*([^,]+?)\s*,\s*(['\"].*?['\"]|[^)]*)\s*\)",
    re.DOTALL,
)
_SEARCH_COURSE_RE = re.compile(
    r"getThongTinNhomLopMonHoc\s*\(\s*[^,]+,\s*['\"]?(\d+)['\"]?\s*\)"
)
_DANG_KY_RE = re.compile(
    r"dangKyNhomLopMonHoc\s*\(\s*[^,]+,\s*['\"]?(\d+)['\"]?\s*,\s*['\"]?(\d+)['\"]?\s*\)"
)
_XOA_KET_QUA_RE = re.compile(
    r"xoaKetQuaDangKy\s*\(\s*['\"]?(\d+)['\"]?\s*,\s*['\"]([^'\"]+)['\"]\s*\)"
)
_COURSE_CODE_RE = re.compile(r"\b([A-Z]{2,5}\d{3,5})\b")
_GROUP_CODE_RE = re.compile(r"\b((?:L|CC|DT|TN|CN|TT|CL|VP|A|B)\d{1,3}[A-Z0-9-]*)\b")
_SLOT_FRACTION_RE = re.compile(r"(?<!/)\b(\d{1,4})\s*/\s*(\d{1,4})\b(?!\s*/)")


class MyBKError(Exception):
    """Base error for MyBK client failures."""


class SessionExpiredError(MyBKError):
    """Raised when the MyBK session cookie has expired or redirected to CAS SSO."""


@dataclass
class DotDKInfo:
    dot_dk_hoc_vien_id: str
    dot_dk_id: str
    khong_dang_ky_yn: bool
    ly_do: str
    raw_text: str


@dataclass
class CourseSearchResult:
    mon_hoc_id: str
    course_code: str
    name: str
    raw_text: str


@dataclass
class LiveGroupInfo:
    nlmh_id: str
    mon_hoc_id: str
    group_code: str
    enrolled: int | None
    capacity: int | None
    remaining: int | None
    groupkem: str
    raw_text: str


@dataclass
class RegisteredCourse:
    ketqua_id: str
    course_code: str
    raw_text: str


@dataclass
class ActionResult:
    ok: bool
    code: str
    message: str
    raw: str


@dataclass
class _ParsedRow:
    cells: list[str]
    attrs_list: list[dict[str, str]]
    raw_text: str


class _TableRowParser(HTMLParser):
    """Lightweight stdlib HTML table row extractor capturing cell text and attributes."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[_ParsedRow] = []
        self._in_tr = False
        self._in_cell = False
        self._current_cells: list[str] = []
        self._current_cell_parts: list[str] = []
        self._current_attrs: list[dict[str, str]] = []
        self._row_text_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        attr_dict = {k.lower(): (v or "") for k, v in attrs}
        if tag_l == "tr":
            self._in_tr = True
            self._current_cells = []
            self._current_attrs = [attr_dict] if attr_dict else []
            self._row_text_parts = []
        elif self._in_tr:
            if attr_dict:
                self._current_attrs.append(attr_dict)
            if tag_l in ("td", "th"):
                self._in_cell = True
                self._current_cell_parts = []

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        if tag_l in ("td", "th") and self._in_cell:
            cell_text = _clean_ws("".join(self._current_cell_parts))
            self._current_cells.append(cell_text)
            self._in_cell = False
        elif tag_l == "tr" and self._in_tr:
            if self._in_cell:
                self._current_cells.append(_clean_ws("".join(self._current_cell_parts)))
                self._in_cell = False
            row_text = _clean_ws(" ".join(self._row_text_parts))
            self.rows.append(
                _ParsedRow(
                    cells=self._current_cells,
                    attrs_list=self._current_attrs,
                    raw_text=row_text,
                )
            )
            self._in_tr = False

    def handle_data(self, data: str) -> None:
        if self._in_tr:
            self._row_text_parts.append(data)
            if self._in_cell:
                self._current_cell_parts.append(data)


def _clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", unescape(text)).strip()


def _extract_rows(html: str) -> list[_ParsedRow]:
    parser = _TableRowParser()
    parser.feed(html)
    parser.close()
    return parser.rows


def _all_attr_strings(row: _ParsedRow) -> list[str]:
    values: list[str] = []
    for attrs in row.attrs_list:
        for v in attrs.values():
            if v:
                values.append(v)
    return values


def _parse_bool_token(token: str) -> bool:
    cleaned = token.strip().strip("'\"").lower()
    return cleaned in ("true", "1", "yes")


def parse_dot_dk_html(html: str) -> list[DotDKInfo]:
    """Parse registration periods from getDanhSachDotDK.action HTML response."""
    results: list[DotDKInfo] = []
    seen: set[tuple[str, str]] = set()

    for row in _extract_rows(html):
        joined_attrs = " ".join(_all_attr_strings(row))
        for match in _DOT_DK_RE.finditer(joined_attrs):
            dot_hv_id, dot_id, khong_dk_raw, ly_do_raw = match.groups()
            key = (dot_hv_id, dot_id)
            if key in seen:
                continue
            seen.add(key)
            results.append(
                DotDKInfo(
                    dot_dk_hoc_vien_id=dot_hv_id,
                    dot_dk_id=dot_id,
                    khong_dang_ky_yn=_parse_bool_token(khong_dk_raw),
                    ly_do=_clean_ws(ly_do_raw.strip().strip("'\"")),
                    raw_text=row.raw_text,
                )
            )

    if not results:
        for match in _DOT_DK_RE.finditer(html):
            dot_hv_id, dot_id, khong_dk_raw, ly_do_raw = match.groups()
            key = (dot_hv_id, dot_id)
            if key in seen:
                continue
            seen.add(key)
            results.append(
                DotDKInfo(
                    dot_dk_hoc_vien_id=dot_hv_id,
                    dot_dk_id=dot_id,
                    khong_dang_ky_yn=_parse_bool_token(khong_dk_raw),
                    ly_do=_clean_ws(ly_do_raw.strip().strip("'\"")),
                    raw_text="",
                )
            )
    return results


def parse_search_courses_html(html: str) -> list[CourseSearchResult]:
    """Parse course rows from searchMonHocDangKy.action HTML response."""
    results: list[CourseSearchResult] = []
    seen_ids: set[str] = set()

    for row in _extract_rows(html):
        joined_attrs = " ".join(_all_attr_strings(row))
        match = _SEARCH_COURSE_RE.search(joined_attrs)
        if not match:
            continue
        mon_hoc_id = match.group(1)
        if mon_hoc_id in seen_ids:
            continue
        seen_ids.add(mon_hoc_id)

        code = ""
        name = ""
        for cell in row.cells:
            code_match = _COURSE_CODE_RE.search(cell.upper())
            if code_match and not code:
                code = code_match.group(1)
                remainder = _clean_ws(cell.upper().replace(code, "", 1)).strip("- ")
                if remainder and not name:
                    name = remainder
            elif cell and not name and not cell.isdigit():
                name = cell
        if not code:
            fallback_match = _COURSE_CODE_RE.search(row.raw_text.upper())
            code = fallback_match.group(1) if fallback_match else ""

        results.append(
            CourseSearchResult(
                mon_hoc_id=mon_hoc_id,
                course_code=code,
                name=name or row.raw_text,
                raw_text=row.raw_text,
            )
        )

    if not results:
        for match in _SEARCH_COURSE_RE.finditer(html):
            mon_hoc_id = match.group(1)
            if mon_hoc_id in seen_ids:
                continue
            seen_ids.add(mon_hoc_id)
            results.append(
                CourseSearchResult(
                    mon_hoc_id=mon_hoc_id,
                    course_code="",
                    name="",
                    raw_text="",
                )
            )
    return results


def _extract_group_code(row: _ParsedRow) -> str:
    for cell in row.cells:
        # Strip course codes before searching for short group tokens like L01, CC02, TN01.
        cleaned = _COURSE_CODE_RE.sub("", cell.upper())
        m = _GROUP_CODE_RE.search(cleaned)
        if m:
            return m.group(1)
    cleaned_all = _COURSE_CODE_RE.sub("", row.raw_text.upper())
    m = _GROUP_CODE_RE.search(cleaned_all)
    return m.group(1) if m else ""


def _extract_slots(text: str) -> tuple[int | None, int | None, int | None]:
    matches = _SLOT_FRACTION_RE.findall(text)
    for used_str, cap_str in matches:
        used, cap = int(used_str), int(cap_str)
        if cap > 0:
            return used, cap, max(0, cap - used)
    return None, None, None


def _extract_groupkem(row: _ParsedRow) -> str:
    for attrs in row.attrs_list:
        if "groupkem" in attrs and attrs["groupkem"]:
            return attrs["groupkem"].strip()
    return ""


def parse_nhom_lop_html(html: str) -> list[LiveGroupInfo]:
    """Parse class group rows, NLMHId, groupkem, and remaining slots from MyBK HTML."""
    results: list[LiveGroupInfo] = []
    seen_nlmh: set[str] = set()

    for row in _extract_rows(html):
        joined_attrs = " ".join(_all_attr_strings(row))
        dk_match = _DANG_KY_RE.search(joined_attrs)
        group_code = _extract_group_code(row)
        enrolled, capacity, remaining = _extract_slots(row.raw_text)
        groupkem = _extract_groupkem(row)

        if dk_match:
            nlmh_id, mon_hoc_id = dk_match.groups()
            if nlmh_id in seen_nlmh:
                continue
            seen_nlmh.add(nlmh_id)
            results.append(
                LiveGroupInfo(
                    nlmh_id=nlmh_id,
                    mon_hoc_id=mon_hoc_id,
                    group_code=group_code,
                    enrolled=enrolled,
                    capacity=capacity,
                    remaining=remaining,
                    groupkem=groupkem,
                    raw_text=row.raw_text,
                )
            )
        elif group_code and capacity is not None and capacity >= 5:
            # Some portals omit the register button when a class is full (e.g. 50/50).
            results.append(
                LiveGroupInfo(
                    nlmh_id="",
                    mon_hoc_id="",
                    group_code=group_code,
                    enrolled=enrolled,
                    capacity=capacity,
                    remaining=remaining,
                    groupkem=groupkem,
                    raw_text=row.raw_text,
                )
            )

    if not results:
        for match in _DANG_KY_RE.finditer(html):
            nlmh_id, mon_hoc_id = match.groups()
            if nlmh_id in seen_nlmh:
                continue
            seen_nlmh.add(nlmh_id)
            results.append(
                LiveGroupInfo(
                    nlmh_id=nlmh_id,
                    mon_hoc_id=mon_hoc_id,
                    group_code="",
                    enrolled=None,
                    capacity=None,
                    remaining=None,
                    groupkem="",
                    raw_text="",
                )
            )
    return results


def parse_ket_qua_html(html: str) -> list[RegisteredCourse]:
    """Parse currently registered courses from getKetQuaDangKy.action HTML response."""
    results: list[RegisteredCourse] = []
    seen: set[str] = set()

    for row in _extract_rows(html):
        joined_attrs = " ".join(_all_attr_strings(row))
        for match in _XOA_KET_QUA_RE.finditer(joined_attrs):
            ketqua_id, course_code = match.groups()
            if ketqua_id in seen:
                continue
            seen.add(ketqua_id)
            results.append(
                RegisteredCourse(
                    ketqua_id=ketqua_id,
                    course_code=course_code.strip().upper(),
                    raw_text=row.raw_text,
                )
            )

    if not results:
        for match in _XOA_KET_QUA_RE.finditer(html):
            ketqua_id, course_code = match.groups()
            if ketqua_id in seen:
                continue
            seen.add(ketqua_id)
            results.append(
                RegisteredCourse(
                    ketqua_id=ketqua_id,
                    course_code=course_code.strip().upper(),
                    raw_text="",
                )
            )
    return results


def _parse_json_or_html_result(raw: str, default_html_msg: str) -> ActionResult:
    try:
        obj = json.loads(raw)
        if isinstance(obj, dict):
            code = str(obj.get("code", "")).upper()
            msg = _clean_ws(re.sub(r"<[^>]+>", " ", str(obj.get("msg", ""))))
            return ActionResult(ok=(code != "ERROR"), code=code, message=msg, raw=raw)
    except (json.JSONDecodeError, TypeError):
        pass
    return ActionResult(ok=True, code="HTML", message=default_html_msg, raw=raw)


class MyBKClient:
    """Session-based client talking to MyBK DKMH .action endpoints."""

    def __init__(
        self,
        cookie: str,
        timeout: float = 15.0,
        debug_dir: str | Path | None = None,
    ) -> None:
        if not cookie.strip():
            raise ValueError("Cookie không được để trống.")
        self.timeout = timeout
        self.debug_dir = Path(debug_dir) if debug_dir else None
        self.session = requests.Session()
        self.session.headers.update(
            {
                "Cookie": cookie.strip(),
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "X-Requested-With": "XMLHttpRequest",
                "Referer": REFERER_URL,
                "User-Agent": (
                    "Mozilla/5.0 (X11; Linux x86_64; rv:161.0) "
                    "Gecko/20100101 Firefox/161.0"
                ),
            }
        )

    def _post(
        self,
        endpoint: str,
        data: dict[str, Any] | str = "",
        save_name: str | None = None,
    ) -> str:
        url = f"{BASE_URL}{endpoint}"
        resp = self.session.post(
            url,
            data=data,
            timeout=self.timeout,
            allow_redirects=False,
        )
        if resp.status_code in (301, 302, 303, 307, 308):
            location = resp.headers.get("Location", "")
            lower_loc = location.lower()
            if any(m in lower_loc for m in ("sso.hcmut.edu.vn", "cas/login", "logout")):
                raise SessionExpiredError(
                    f"Phiên đăng nhập hết hạn (redirect tới {location})."
                )
            raise MyBKError(f"Redirect bất thường ({resp.status_code}) -> {location}")

        if resp.status_code in (401, 403):
            raise SessionExpiredError(f"Không có quyền hoặc hết phiên (HTTP {resp.status_code}).")

        resp.raise_for_status()
        text = resp.text
        lower_text = text.lower()
        if any(marker in lower_text for marker in LOGIN_MARKERS):
            raise SessionExpiredError(
                "Phiên đăng nhập MyBK đã hết hạn (server trả về trang CAS SSO)."
            )

        if self.debug_dir and save_name:
            self.debug_dir.mkdir(parents=True, exist_ok=True)
            (self.debug_dir / save_name).write_text(text, encoding="utf-8")

        return text

    def raw_post(
        self,
        endpoint: str,
        data: dict[str, Any] | str = "",
        save_name: str | None = None,
    ) -> str:
        """Perform a raw POST to a MyBK .action endpoint."""
        return self._post(endpoint, data=data, save_name=save_name)

    def get_danh_sach_dot_dk(self, hoc_ky_id: str) -> list[DotDKInfo]:
        html = self._post(
            "getDanhSachDotDK.action",
            data={"hocKyId": str(hoc_ky_id)},
            save_name=f"dotdk_{hoc_ky_id}.html",
        )
        return parse_dot_dk_html(html)

    def select_dot_dk(self, dot_dk_id: str, dot_dk_hoc_vien_id: str) -> ActionResult:
        raw = self._post(
            "getLichDangKy.action",
            data={
                "dotDKId": str(dot_dk_id),
                "dotDKHocVienId": str(dot_dk_hoc_vien_id),
            },
            save_name=f"lichdk_{dot_dk_id}.html",
        )
        return _parse_json_or_html_result(raw, "Đã chọn đợt đăng ký.")

    def search_mon_hoc(self, msmh: str) -> list[CourseSearchResult]:
        html = self._post(
            "searchMonHocDangKy.action",
            data={"msmh": str(msmh).strip()},
            save_name=f"search_{msmh.strip()}.html",
        )
        return parse_search_courses_html(html)

    def get_nhom_lop(self, mon_hoc_id: str) -> list[LiveGroupInfo]:
        html = self._post(
            "getThongTinNhomLopMonHoc.action",
            data={"monHocId": str(mon_hoc_id)},
            save_name=f"nhomlop_{mon_hoc_id}.html",
        )
        return parse_nhom_lop_html(html)

    def dang_ky(self, nlmh_id: str) -> ActionResult:
        raw = self._post(
            "dangKy.action",
            data={"NLMHId": str(nlmh_id)},
        )
        res = _parse_json_or_html_result(raw, "Đã gửi đăng ký.")
        if res.code == "HTML":
            return ActionResult(
                ok=False,
                code="UNEXPECTED_HTML",
                message="Phản hồi đăng ký không phải JSON hợp lệ.",
                raw=raw,
            )
        return res

    def get_ket_qua_dang_ky(self) -> list[RegisteredCourse]:
        raw = self._post("getKetQuaDangKy.action", data="", save_name="ketqua.html")
        try:
            obj = json.loads(raw)
            if isinstance(obj, dict):
                code = str(obj.get("code", "")).upper()
                msg = _clean_ws(re.sub(r"<[^>]+>", " ", str(obj.get("msg", ""))))
                if code == "ERROR":
                    raise MyBKError(msg or "Lỗi khi lấy kết quả đăng ký.")
                return []
        except (json.JSONDecodeError, TypeError):
            pass
        return parse_ket_qua_html(raw)

    def xac_nhan_ket_qua(self) -> ActionResult:
        raw = self._post("xacNhanKetQuaDangKy.action", data="")
        return _parse_json_or_html_result(raw, "Kết quả đăng ký đã được xác nhận.")

    def hieu_chinh_ket_qua(self, ketqua_id: str, nlmh_id: str) -> ActionResult:
        raw = self._post(
            "hieuChinhKetQuaDangKy.action",
            data={"ketquaId": str(ketqua_id), "nlmhId": str(nlmh_id)},
        )
        return _parse_json_or_html_result(raw, "Đã gửi hiệu chỉnh nhóm lớp.")

    def xoa_ket_qua(self, ketqua_id: str) -> ActionResult:
        raw = self._post(
            "xoaKetQuaDangKy.action",
            data={"ketquaId": str(ketqua_id)},
        )
        return _parse_json_or_html_result(raw, "Đã hủy kết quả đăng ký.")
