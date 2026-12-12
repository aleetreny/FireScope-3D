"""Strict decoder for the MCD64A1.061 HDF4 compressed fields."""

import struct
import zlib

import numpy as np


def segments(buf):
    if buf[:4] != b"\x0e\x03\x13\x01":
        raise ValueError("Invalid HDF4 signature")
    chunks = []
    headers = {}
    pos = 4
    while len(chunks) < 12:
        if pos + 6 > len(buf):
            return pos + 6, None
        n, next_dd = struct.unpack_from(">HI", buf, pos)
        if not 0 < n <= 1024:
            raise ValueError("Unexpected HDF4 directory")
        end = pos + 6 + 12 * n
        if end > len(buf):
            return end, None
        for i in range(n):
            tag, ref, at, size = struct.unpack_from(">HHII", buf, pos + 6 + i * 12)
            if tag == 16445 and size == 16:
                headers[ref] = at
            if tag == 40:
                if ref != len(chunks) + 1 or not 0 < size <= 3000000:
                    raise ValueError("Unexpected compressed chunk")
                chunks.append((at, at + size, headers[ref]))
                if len(chunks) == 12:
                    break
        if len(chunks) < 12 and next_dd <= pos:
            raise ValueError("Incomplete directory")
        pos = next_dd
    return max(end, max(stop for _, stop, _ in chunks)), chunks


def fields(data):
    required, parts = segments(data)
    if not parts or required > len(data):
        raise ValueError("Truncated HDF4")
    for i, (lo, hi, desc) in enumerate(parts):
        descriptor = struct.unpack_from(">HHIHHHH", data, desc)
        width = 2 if i < 4 else 1
        if descriptor != (3, 0, 1440000 * width, i + 1, 0, 4, 4):
            raise ValueError(f"Unexpected layout {descriptor}")
    for start, dtype in ((0, ">i2"), (4, "u1"), (8, "u1")):
        a = np.empty((4, 1440000), dtype=dtype)
        for j, (lo, hi, _) in enumerate(parts[start : start + 4]):
            a[j, :] = np.frombuffer(zlib.decompress(data[lo:hi]), dtype)
        yield a.ravel()
