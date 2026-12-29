"""Shared Microsoft-Excel-compatible XLSX exporter with embedded images, multiline Sent PCS formatting, and dynamic sizing."""
from __future__ import annotations

import base64
import io
import math
import re
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.utils.units import pixels_to_EMU
from PIL import Image

from .security import sanitize_excel_cell
from .storage import open_stored_image

_HEADER_FILL = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
_HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
_ZEBRA_FILL = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
_BODY_FONT = Font(name="Calibri", size=10, color="0F172A")
_THIN_SIDE = Side(border_style="thin", color="CBD5E1")
_CELL_BORDER = Border(left=_THIN_SIDE, right=_THIN_SIDE, top=_THIN_SIDE, bottom=_THIN_SIDE)


def format_qty_clean(value: Any) -> str:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return str(value or "").strip()
    if num.is_integer():
        return str(int(num))
    return f"{num:.4f}".rstrip("0").rstrip(".")


def format_short_date_ddmm(iso_date: str) -> str:
    """Format YYYY-MM-DD as DD/MM/YYYY for the Order Status Sent PCS cell display."""
    raw = str(iso_date or "").strip()
    if not raw:
        return ""
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", raw)
    if m:
        return f"{m.group(3)}/{m.group(2)}/{m.group(1)}"
    m2 = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})", raw)
    if m2:
        yr = m2.group(3)
        if len(yr) == 2:
            yr = f"20{yr}"
        return f"{int(m2.group(1)):02d}/{int(m2.group(2)):02d}/{yr}"
    m3 = re.match(r"^(\d{1,2})[/-](\d{1,2})$", raw)
    if m3:
        return f"{int(m3.group(1)):02d}/{int(m3.group(2)):02d}"
    return raw


def format_sent_entry_line(quantity: Any, unit: str = "pcs", sent_date: str = "") -> str:
    """Return 'Quantity Unit - DD/MM/YYYY' matching the required Order Status display."""
    qty_str = format_qty_clean(quantity)
    unit_str = (unit or "pcs").strip()
    date_str = format_short_date_ddmm(sent_date)
    left = f"{qty_str} {unit_str}".strip()
    return f"{left} - {date_str}" if date_str else left


def format_remarks_history_lines(remarks: list[dict[str, Any]]) -> str:
    """Format historical remarks list into multi-line Excel text preserving employee name, date, and time."""
    lines: list[str] = []
    for r in remarks or []:
        txt = str(r.get("text") or "").strip()
        if not txt:
            continue
        by = str(r.get("created_by_name") or "").strip()
        at_raw = str(r.get("created_at") or "").strip()
        when = ""
        if at_raw:
            try:
                dt = datetime.fromisoformat(at_raw.replace("Z", "+00:00"))
                when = dt.strftime("%d/%m/%Y %H:%M")
            except Exception:
                when = at_raw[:16].replace("T", " ")
        tag = str(r.get("remark_type") or "").strip()
        tag_prefix = f"[{tag.replace('_', ' ').title()}] " if tag and tag != "general" else ""
        meta = " · ".join(p for p in (by, when) if p)
        if meta:
            lines.append(f"{tag_prefix}{txt} ({meta})")
        else:
            lines.append(f"{tag_prefix}{txt}")
    return "\n".join(lines)


def _load_image_bytes(src: str, storage_root: Path, cache: dict[str, bytes | None], thumb_px: int = 92) -> tuple[bytes, int, int] | None:
    """Load an image from local storage, sample file endpoint, data URI, or URL and return (jpeg_bytes, width, height)."""
    key = (src or "").strip()
    if not key:
        return None
    if key in cache:
        cached = cache[key]
        if cached is None:
            return None
        with Image.open(io.BytesIO(cached)) as im:
            return cached, im.width, im.height

    raw_img: Image.Image | None = None
    try:
        if key.startswith("data:image/"):
            b64_part = key.split(",", 1)[1] if "," in key else ""
            raw_bytes = base64.b64decode(b64_part)
            raw_img = Image.open(io.BytesIO(raw_bytes))
            raw_img.load()
        elif key.startswith("/api/sample-dispatches/file/"):
            fname = Path(key.split("?", 1)[0]).name
            sample_root = (storage_root / "samples").resolve()
            target = (sample_root / fname).resolve()
            if target.is_relative_to(sample_root) and target.is_file():
                raw_img = Image.open(target)
                raw_img.load()
        elif key.startswith("/api/custom-fields/file/"):
            fname = Path(key.split("?", 1)[0]).name
            custom_root = (storage_root / "custom_media").resolve()
            target = (custom_root / fname).resolve()
            if target.is_relative_to(custom_root) and target.is_file():
                raw_img = Image.open(target)
                raw_img.load()
        elif key.startswith("/api/orders/file/"):
            fname = Path(key.split("?", 1)[0]).name
            ord_root = (storage_root / "order_images").resolve()
            target = (ord_root / fname).resolve()
            if target.is_relative_to(ord_root) and target.is_file():
                raw_img = Image.open(target)
                raw_img.load()
        elif key.startswith("/storage/"):
            rel = key[len("/storage/") :].split("?", 1)[0].lstrip("/")
            raw_img = open_stored_image(rel, storage_root)
        elif key.startswith("http://") or key.startswith("https://"):
            req = urllib.request.Request(key, headers={"User-Agent": "YinduArtsERP/1.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw_bytes = resp.read()
            raw_img = Image.open(io.BytesIO(raw_bytes))
            raw_img.load()
        else:
            rel = key.split("?", 1)[0].lstrip("/")
            raw_img = open_stored_image(rel, storage_root)
    except Exception:
        cache[key] = None
        return None

    if raw_img is None:
        cache[key] = None
        return None

    try:
        if raw_img.mode in ("RGBA", "LA") or (raw_img.mode == "P" and "transparency" in raw_img.info):
            bg = Image.new("RGB", raw_img.size, (255, 255, 255))
            rgba = raw_img.convert("RGBA")
            bg.paste(rgba, mask=rgba.split()[3])
            rgb = bg
        else:
            rgb = raw_img.convert("RGB")
        rgb.thumbnail((thumb_px, thumb_px), Image.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=85, optimize=True)
        out_bytes = buf.getvalue()
        cache[key] = out_bytes
        return out_bytes, rgb.width, rgb.height
    except Exception:
        cache[key] = None
        return None
    finally:
        try:
            raw_img.close()
        except Exception:
            pass


def _estimate_wrapped_lines(text: Any, col_width_chars: float) -> int:
    s = str(text or "")
    if not s:
        return 1
    usable = max(8.0, col_width_chars - 2.0)
    total = 0
    for line in s.split("\n"):
        if not line:
            total += 1
        else:
            total += max(1, math.ceil(len(line) / usable))
    return total


def embed_image_in_cell(
    ws: Any,
    row_idx_1based: int,
    col_idx_1based: int,
    jpeg_bytes: bytes,
    width_px: int,
    height_px: int,
    keep_alive: list[io.BytesIO],
    pad_px: int = 5,
    offset_x_px: int = 0,
    offset_y_px: int = 0,
) -> None:
    """Anchor an image strictly inside a single Excel cell using OneCellAnchor with pixel padding and positioning."""
    buf = io.BytesIO(jpeg_bytes)
    keep_alive.append(buf)
    xl_img = XLImage(buf)
    xl_img.width = width_px
    xl_img.height = height_px
    col_off = max(0, int(pad_px + offset_x_px))
    row_off = max(0, int(pad_px + offset_y_px))
    marker = AnchorMarker(
        col=col_idx_1based - 1,
        colOff=pixels_to_EMU(col_off),
        row=row_idx_1based - 1,
        rowOff=pixels_to_EMU(row_off),
    )
    size = XDRPositiveSize2D(pixels_to_EMU(width_px), pixels_to_EMU(height_px))
    xl_img.anchor = OneCellAnchor(_from=marker, ext=size)
    ws.add_image(xl_img)


def write_styled_worksheet(
    ws: Any,
    columns: list[dict[str, Any]],
    rows: list[dict[str, Any]],
    storage_root: Path,
    keep_alive: list[io.BytesIO],
    img_cache: dict[str, bytes | None] | None = None,
    thumb_px: int = 86,
) -> None:
    """Write a styled worksheet where columns with type='image' embed actual images inside cells.

    Each column dict: {"key": str, "label": str, "type": "text"|"number"|"currency"|"date"|"image"|"multiline", "width": optional float}
    Each row dict maps column key -> cell value (for type='image', pass an image path/URL string or None).
    """
    cache = img_cache if img_cache is not None else {}
    ws.freeze_panes = "A2"
    ws.views.sheetView[0].showGridLines = True

    headers = [str(c.get("label") or c.get("key") or "") for c in columns]
    ws.append(headers)
    ws.row_dimensions[1].height = 28

    col_widths: list[float] = []
    for col_idx, c in enumerate(columns, start=1):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = _HEADER_FONT
        cell.fill = _HEADER_FILL
        cell.border = _CELL_BORDER
        cell.alignment = Alignment(horizontal="center" if c.get("type") == "image" else "left", vertical="center", wrap_text=True)

        explicit_w = c.get("width")
        if explicit_w:
            width = float(explicit_w)
        elif c.get("type") == "image":
            width = max(14.0, round(thumb_px / 6.8 + 2.8, 1))
        elif c.get("type") == "multiline":
            width = max(24.0, min(42.0, len(headers[col_idx - 1]) + 8.0))
        else:
            width = max(13.0, min(36.0, len(headers[col_idx - 1]) + 5.0))
        col_widths.append(width)

    max_img_width_by_col: dict[int, int] = {}

    for r_offset, row_data in enumerate(rows):
        excel_row = r_offset + 2
        row_height_pt = 20.0
        is_zebra = (r_offset % 2) == 1

        for col_idx, c in enumerate(columns, start=1):
            key = str(c.get("key") or "")
            ctype = str(c.get("type") or "text")
            val = row_data.get(key)
            cell = ws.cell(row=excel_row, column=col_idx)
            cell.font = _BODY_FONT
            cell.border = _CELL_BORDER
            if is_zebra:
                cell.fill = _ZEBRA_FILL

            if ctype == "image":
                cell.value = ""
                meta = row_data.get("__image_meta") if isinstance(row_data.get("__image_meta"), dict) else {}
                align_h = str(meta.get("align_h") or "center").lower()
                align_v = str(meta.get("align_v") or "center").lower()
                if align_v == "middle":
                    align_v = "center"
                if align_h not in {"left", "center", "right"}:
                    align_h = "center"
                if align_v not in {"top", "center", "bottom"}:
                    align_v = "center"
                cell.alignment = Alignment(horizontal=align_h, vertical=align_v)
                src = str(val or "").strip()
                if src:
                    target_w = int(meta.get("width_px") or thumb_px) if meta and c.get("use_image_meta") else thumb_px
                    target_h = int(meta.get("height_px") or target_w) if meta and c.get("use_image_meta") else thumb_px
                    target_px = max(32, min(280, max(target_w, target_h)))
                    loaded = _load_image_bytes(src, storage_root, cache, thumb_px=target_px)
                    if loaded is not None:
                        jbytes, iw, ih = loaded
                        # Apply explicit width/height bounds if configured for Order Management positioning
                        if meta and c.get("use_image_meta"):
                            scale_w = max(28, min(260, int(meta.get("width_px") or iw)))
                            scale_h = max(28, min(260, int(meta.get("height_px") or ih)))
                            ratio = min(scale_w / max(1, iw), scale_h / max(1, ih))
                            iw = max(24, int(round(iw * ratio)))
                            ih = max(24, int(round(ih * ratio)))
                        col_px_est = col_widths[col_idx - 1] * 7.0
                        off_x = max(0, int(meta.get("offset_x") or 0)) if meta and c.get("use_image_meta") else 0
                        off_y = max(0, int(meta.get("offset_y") or 0)) if meta and c.get("use_image_meta") else 0
                        if align_h == "center" and col_px_est > iw + 10:
                            off_x += int((col_px_est - iw - 10) / 2)
                        elif align_h == "right" and col_px_est > iw + 10:
                            off_x += int(col_px_est - iw - 10)
                        embed_image_in_cell(ws, excel_row, col_idx, jbytes, iw, ih, keep_alive, pad_px=5, offset_x_px=off_x, offset_y_px=off_y)
                        max_img_width_by_col[col_idx] = max(max_img_width_by_col.get(col_idx, 0), iw + max(0, int(meta.get("offset_x") or 0)) if (meta and c.get("use_image_meta")) else iw)
                        needed_pt = (ih + max(0, int(meta.get("offset_y") or 0)) if (meta and c.get("use_image_meta")) else ih) * 0.78 + 11.0
                        row_height_pt = max(row_height_pt, needed_pt)
            elif ctype == "checkbox":
                truthy = val in (True, 1, "1", "true", "True", "yes", "Yes", "YES", "checked")
                cell.value = "Yes" if truthy else ("No" if val in (False, 0, "0", "false", "False", "no", "No", "NO") else "")
                cell.alignment = Alignment(horizontal="center", vertical="center")
            elif ctype in ("number", "currency", "quantity"):
                if val is None or val == "":
                    cell.value = ""
                else:
                    try:
                        cell.value = float(val)
                        if ctype == "currency":
                            cell.number_format = '#,##0.00'
                    except (TypeError, ValueError):
                        cell.value = sanitize_excel_cell(str(val))
                cell.alignment = Alignment(horizontal="right", vertical="center", wrap_text=False)
            else:
                text_val = "" if val is None else str(val)
                cell.value = sanitize_excel_cell(text_val)
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
                if ctype != "date" and text_val:
                    longest_line = max((len(ln) for ln in text_val.split("\n")), default=0)
                    col_widths[col_idx - 1] = min(48.0, max(col_widths[col_idx - 1], longest_line + 3.0))
                line_count = _estimate_wrapped_lines(text_val, col_widths[col_idx - 1])
                if line_count > 1:
                    row_height_pt = max(row_height_pt, line_count * 15.5 + 8.0)

        ws.row_dimensions[excel_row].height = round(min(409.0, row_height_pt), 1)

    for col_idx, width in enumerate(col_widths, start=1):
        if col_idx in max_img_width_by_col:
            img_w_chars = round(max_img_width_by_col[col_idx] / 6.8 + 2.8, 1)
            width = max(width, img_w_chars)
        ws.column_dimensions[get_column_letter(col_idx)].width = width


def build_workbook_bytes(
    title: str,
    columns: list[dict[str, Any]],
    rows: list[dict[str, Any]],
    storage_root: Path,
    thumb_px: int = 86,
) -> bytes:
    """Create a single-worksheet XLSX file in memory and return its raw bytes."""
    wb = Workbook()
    ws = wb.active
    safe_title = re.sub(r"[\[\]:*?/\\]", "-", str(title or "Export"))[:31].strip() or "Export"
    ws.title = safe_title
    keep_alive: list[io.BytesIO] = []
    cache: dict[str, bytes | None] = {}
    write_styled_worksheet(ws, columns, rows, storage_root, keep_alive, img_cache=cache, thumb_px=thumb_px)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
