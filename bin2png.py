#!/usr/bin/env python3
"""Wrap a binary file into a lossless 8-bit greyscale PNG (artifact hosts serve images, not .bin).
Payload = 4-byte little-endian length + data; rows of W bytes, filter 0."""
import struct, sys, zlib
src, dst = sys.argv[1:3]; W = 4096
data = open(src, 'rb').read(); payload = struct.pack('<I', len(data)) + data
H = (len(payload) + W - 1) // W; payload += b'\0' * (H * W - len(payload))
raw = b''.join(b'\0' + payload[r * W:(r + 1) * W] for r in range(H))
def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', W, H, 8, 0, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
open(dst, 'wb').write(png); print(dst, len(png))
