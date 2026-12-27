"""Independent MIT xmodem 0.4.7 receiver: anonymous stdin/out pipes only."""
import logging
import os
import select
import sys
import time
from xmodem import XMODEM

logging.disable(logging.CRITICAL)

def getc(count, timeout=1):
    buf = bytearray()
    deadline = time.monotonic() + timeout
    while len(buf) < count:
        wait = max(0, deadline - time.monotonic())
        if not select.select([0], [], [], wait)[0]:
            return bytes(buf) if buf else None
        chunk = os.read(0, count - len(buf))
        if not chunk:
            return bytes(buf) if buf else None
        buf.extend(chunk)
    return bytes(buf)

def putc(data, timeout=1):
    n = 0
    while n < len(data):
        n += os.write(1, data[n:])
    return n

with open(sys.argv[1], 'wb') as out:
    received = XMODEM(getc, putc).recv(out, crc_mode=int(sys.argv[2]), timeout=2, retry=8, delay=0)
if received is None:
    sys.exit(1)
