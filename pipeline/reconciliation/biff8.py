"""Minimal read-only OLE2 / BIFF8 (.xls) parser for PT-FireSprd_Metadata_ZENODO.xls.

Zero external dependencies; exposes exact raw cell types (number/date serial vs string)
so catalogue date anomalies can be audited directly against the primary workbook bytes.
"""

from __future__ import annotations

import struct
from datetime import datetime, timedelta


def _read_ole2_stream(data: bytes, target_names: tuple[str, ...] = ("Workbook", "Book")) -> bytes:
    if data[:8] != b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        raise ValueError("Not an OLE2 Compound Document")
    sector_shift = struct.unpack_from("<H", data, 30)[0]
    mini_sector_shift = struct.unpack_from("<H", data, 32)[0]
    sector_size = 1 << sector_shift
    mini_sector_size = 1 << mini_sector_shift
    first_dir_sector = struct.unpack_from("<i", data, 48)[0]
    mini_cutoff = struct.unpack_from("<I", data, 56)[0]
    first_minifat_sector = struct.unpack_from("<i", data, 60)[0]
    first_difat_sector = struct.unpack_from("<i", data, 68)[0]

    def sector_bytes(sid: int) -> bytes:
        off = (sid + 1) * sector_size
        return data[off : off + sector_size]

    # Collect DIFAT entries (109 in header, plus DIFAT chain if any)
    difat = list(struct.unpack_from("<109i", data, 76))
    cur = first_difat_sector
    while cur >= 0:
        buf = sector_bytes(cur)
        ents = struct.unpack_from(f"<{sector_size // 4 - 1}i", buf, 0)
        difat.extend(ents)
        cur = struct.unpack_from("<i", buf, sector_size - 4)[0]

    # Build FAT
    fat: list[int] = []
    for fsid in difat:
        if fsid < 0:
            break
        fat.extend(struct.unpack(f"<{sector_size // 4}i", sector_bytes(fsid)))

    def read_chain(start: int, size: int | None = None) -> bytes:
        out = bytearray()
        sid = start
        seen = set()
        while sid >= 0 and sid not in seen:
            seen.add(sid)
            out.extend(sector_bytes(sid))
            sid = fat[sid]
        return bytes(out[:size]) if size is not None else bytes(out)

    dir_bytes = read_chain(first_dir_sector)
    entries = []
    for off in range(0, len(dir_bytes), 128):
        ent = dir_bytes[off : off + 128]
        name_len = struct.unpack_from("<H", ent, 64)[0]
        etype = ent[66]
        if etype == 0 or name_len < 2:
            continue
        name = ent[: name_len - 2].decode("utf-16le", errors="replace")
        start_sec = struct.unpack_from("<i", ent, 116)[0]
        size = struct.unpack_from("<Q", ent, 120)[0]
        if sector_size == 512:
            size &= 0xFFFFFFFF
        entries.append((name, etype, start_sec, size))

    root = next(e for e in entries if e[1] == 5)
    mini_stream = read_chain(root[2], root[3]) if root[2] >= 0 else b""
    minifat: list[int] = []
    if first_minifat_sector >= 0:
        mf_bytes = read_chain(first_minifat_sector)
        minifat = list(struct.unpack(f"<{len(mf_bytes) // 4}i", mf_bytes))

    for name, etype, start_sec, size in entries:
        if name in target_names:
            if size < mini_cutoff:
                out = bytearray()
                sid = start_sec
                while sid >= 0:
                    out.extend(mini_stream[sid * mini_sector_size : (sid + 1) * mini_sector_size])
                    sid = minifat[sid]
                return bytes(out[:size])
            return read_chain(start_sec, size)
    raise KeyError(f"Workbook stream not found; entries={[e[0] for e in entries]}")


def _decode_rk(rk: int) -> float | int:
    is_div100 = bool(rk & 1)
    is_int = bool(rk & 2)
    if is_int:
        val = float(rk >> 2)
        if rk & 0x80000000:
            val = float((rk - 0x100000000) >> 2)
    else:
        val = struct.unpack("<d", struct.pack("<II", 0, rk & 0xFFFFFFFC))[0]
    if is_div100:
        val /= 100.0
    if val == int(val):
        return int(val)
    return val


def _parse_sst(records: list[tuple[int, bytes]]) -> list[str]:
    """Parse BIFF8 SST + CONTINUE records."""
    # Combine payload segments with boundary info
    segs = [payload for _, payload in records]
    seg_idx = 0
    pos = 8  # skip cstTotal (4), cstUnique (4)
    total_unique = struct.unpack_from("<I", segs[0], 4)[0]

    def read_bytes(n: int) -> bytes:
        nonlocal seg_idx, pos
        if pos + n <= len(segs[seg_idx]):
            out = segs[seg_idx][pos : pos + n]
            pos += n
            return out
        # Should not split fixed header fields, only string chars
        out = bytearray()
        while len(out) < n:
            if pos >= len(segs[seg_idx]):
                seg_idx += 1
                pos = 0
            take = min(n - len(out), len(segs[seg_idx]) - pos)
            out.extend(segs[seg_idx][pos : pos + take])
            pos += take
        return bytes(out)

    strings: list[str] = []
    for _ in range(total_unique):
        if pos >= len(segs[seg_idx]):
            seg_idx += 1
            pos = 0
        cch = struct.unpack_from("<H", segs[seg_idx], pos)[0]
        pos += 2
        flags = segs[seg_idx][pos]
        pos += 1
        high_byte = bool(flags & 0x01)
        ext_st = bool(flags & 0x04)
        rich_st = bool(flags & 0x08)
        c_run = struct.unpack_from("<H", segs[seg_idx], pos)[0] if rich_st else 0
        if rich_st:
            pos += 2
        cb_ext = struct.unpack_from("<I", segs[seg_idx], pos)[0] if ext_st else 0
        if ext_st:
            pos += 4
        chars = []
        rem = cch
        while rem > 0:
            if pos >= len(segs[seg_idx]):
                seg_idx += 1
                pos = 1  # CONTINUE starts with 1-byte option flag!
                high_byte = bool(segs[seg_idx][0] & 0x01)
            bpc = 2 if high_byte else 1
            avail = (len(segs[seg_idx]) - pos) // bpc
            take = min(rem, avail)
            raw = segs[seg_idx][pos : pos + take * bpc]
            pos += take * bpc
            chars.append(raw.decode("utf-16le" if high_byte else "latin1"))
            rem -= take
        if c_run:
            read_bytes(c_run * 4)
        if cb_ext:
            read_bytes(cb_ext)
        strings.append("".join(chars))
    return strings


def excel_serial_to_date(serial: float | int, datemode1904: bool = False) -> str:
    base = datetime(1904, 1, 1) if datemode1904 else datetime(1899, 12, 30)
    dt = base + timedelta(days=float(serial))
    return dt.strftime("%Y-%m-%d")


def read_xls_first_sheet(xls_bytes: bytes) -> tuple[list[str], list[dict[str, dict]]]:
    """Return (headers, rows) where each cell is {'raw': val, 'kind': kind, 'xf': xf, 'fmt_id': fmt_id, 'value': display_val}."""
    wb = _read_ole2_stream(xls_bytes)
    pos = 0
    recs: list[tuple[int, bytes, int]] = []
    while pos + 4 <= len(wb):
        rt, ln = struct.unpack_from("<HH", wb, pos)
        recs.append((rt, wb[pos + 4 : pos + 4 + ln], pos))
        pos += 4 + ln

    datemode1904 = False
    sst_recs: list[tuple[int, bytes]] = []
    in_sst = False
    custom_formats: dict[int, str] = {}
    xf_fmt_ids: list[int] = []
    sheet_offsets: list[tuple[str, int]] = []

    for rt, payload, _ in recs:
        if rt == 0x00FC:  # SST
            sst_recs = [(rt, payload)]
            in_sst = True
            continue
        if rt == 0x003C and in_sst:  # CONTINUE
            sst_recs.append((rt, payload))
            continue
        in_sst = False
        if rt == 0x0022:  # DATEMODE
            datemode1904 = bool(struct.unpack_from("<H", payload, 0)[0])
        elif rt == 0x041E:  # FORMAT
            fid = struct.unpack_from("<H", payload, 0)[0]
            cch = struct.unpack_from("<H", payload, 2)[0]
            hb = bool(payload[4] & 1)
            fstr = payload[5 : 5 + cch * (2 if hb else 1)].decode("utf-16le" if hb else "latin1")
            custom_formats[fid] = fstr
        elif rt == 0x00E0:  # XF
            fmt_id = struct.unpack_from("<H", payload, 2)[0]
            xf_fmt_ids.append(fmt_id)
        elif rt == 0x0085:  # BOUNDSHEET
            bof_off = struct.unpack_from("<I", payload, 0)[0]
            cch = payload[6]
            hb = bool(payload[7] & 1)
            name = payload[8 : 8 + cch * (2 if hb else 1)].decode("utf-16le" if hb else "latin1")
            sheet_offsets.append((name, bof_off))
        elif rt == 0x000A and sheet_offsets:  # EOF of workbook globals
            break

    sst = _parse_sst(sst_recs) if sst_recs else []
    builtin_date_fmts = set(range(14, 23)) | set(range(45, 48))

    def is_date_fmt(fmt_id: int) -> bool:
        if fmt_id in builtin_date_fmts:
            return True
        fs = custom_formats.get(fmt_id, "").lower()
        return any(tok in fs for tok in ("yy", "mm", "dd"))

    # Parse first sheet starting at sheet_offsets[0][1]
    start_off = sheet_offsets[0][1]
    cells: dict[tuple[int, int], dict] = {}
    pos = start_off
    while pos + 4 <= len(wb):
        rt, ln = struct.unpack_from("<HH", wb, pos)
        payload = wb[pos + 4 : pos + 4 + ln]
        pos += 4 + ln
        if rt == 0x000A:  # EOF
            break
        if rt == 0x00FD:  # LABELSST
            r, c, xf, idx = struct.unpack_from("<HHHI", payload, 0)
            s = sst[idx]
            cells[(r, c)] = dict(raw=s, kind="LABELSST", xf=xf, fmt_id=xf_fmt_ids[xf], value=s)
        elif rt == 0x0203:  # NUMBER
            r, c, xf, val = struct.unpack_from("<HHHd", payload, 0)
            fid = xf_fmt_ids[xf]
            disp = excel_serial_to_date(val, datemode1904) if is_date_fmt(fid) else val
            cells[(r, c)] = dict(raw=val, kind="NUMBER", xf=xf, fmt_id=fid, value=disp)
        elif rt == 0x027E:  # RK
            r, c, xf, rk = struct.unpack_from("<HHHI", payload, 0)
            val = _decode_rk(rk)
            fid = xf_fmt_ids[xf]
            disp = excel_serial_to_date(val, datemode1904) if is_date_fmt(fid) else val
            cells[(r, c)] = dict(raw=val, kind="RK", xf=xf, fmt_id=fid, value=disp)
        elif rt == 0x00BD:  # MULRK
            r, c_first = struct.unpack_from("<HH", payload, 0)
            c_last = struct.unpack_from("<H", payload, len(payload) - 2)[0]
            off = 4
            for c in range(c_first, c_last + 1):
                xf, rk = struct.unpack_from("<HI", payload, off)
                off += 6
                val = _decode_rk(rk)
                fid = xf_fmt_ids[xf]
                disp = excel_serial_to_date(val, datemode1904) if is_date_fmt(fid) else val
                cells[(r, c)] = dict(raw=val, kind="MULRK", xf=xf, fmt_id=fid, value=disp)
        elif rt == 0x0006:  # FORMULA (cached value in bytes 6..14)
            r, c, xf = struct.unpack_from("<HHH", payload, 0)
            val_bytes = payload[6:14]
            fid = xf_fmt_ids[xf]
            if val_bytes[6:8] == b"\xff\xff":
                cells[(r, c)] = dict(raw=None, kind="FORMULA_SPECIAL", xf=xf, fmt_id=fid, value=None)
            else:
                val = struct.unpack("<d", val_bytes)[0]
                disp = excel_serial_to_date(val, datemode1904) if is_date_fmt(fid) else val
                cells[(r, c)] = dict(raw=val, kind="FORMULA_NUM", xf=xf, fmt_id=fid, value=disp)

    max_r = max(r for r, _ in cells)
    max_c = max(c for _, c in cells)
    headers = [str(cells.get((0, c), {}).get("value", f"col_{c}")).strip() for c in range(max_c + 1)]
    rows = []
    for r in range(1, max_r + 1):
        row = {}
        non_empty = False
        for c, h in enumerate(headers):
            if (r, c) in cells:
                row[h] = cells[(r, c)]
                non_empty = True
            else:
                row[h] = dict(raw=None, kind="EMPTY", xf=None, fmt_id=None, value=None)
        if non_empty:
            rows.append(row)
    return headers, rows
