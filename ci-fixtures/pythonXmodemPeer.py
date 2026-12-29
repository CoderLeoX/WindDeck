"""Independent MIT xmodem 0.4.7 receiver: anonymous stdin/out pipes only."""
import logging
import os
import queue
import threading
import sys
import time
from xmodem import XMODEM

logging.disable(logging.CRITICAL)

# Windows select() only accepts sockets, not anonymous stdin pipes.
# Read binary data once on a daemon thread, preserving the receiver's per-call
# total timeout and bounding buffered data. stdin/stdout are not text streams.
if os.name == 'nt':
    import msvcrt
    msvcrt.setmode(0, os.O_BINARY)
    msvcrt.setmode(1, os.O_BINARY)

incoming = queue.Queue(maxsize=16)
pending = bytearray()
eof = False

def read_pipe():
    while True:
        try:
            chunk = os.read(0, 4096)
        except OSError as error:
            incoming.put(error)
            return
        incoming.put(chunk if chunk else None)
        if not chunk:
            return

threading.Thread(target=read_pipe, daemon=True).start()

def getc(count, timeout=1):
    global eof
    buf = bytearray()
    deadline = time.monotonic() + timeout
    while len(buf) < count:
        if not pending:
            if eof:
                break
            try:
                chunk = incoming.get(timeout=max(0, deadline - time.monotonic()))
            except queue.Empty:
                break
            if isinstance(chunk, OSError):
                raise chunk
            if chunk is None:
                eof = True
                break
            pending.extend(chunk)
        n = min(count - len(buf), len(pending))
        buf.extend(pending[:n])
        del pending[:n]
    return bytes(buf) if buf else None

def putc(data, timeout=1):
    n = 0
    while n < len(data):
        n += os.write(1, data[n:])
    return n

with open(sys.argv[1], 'wb') as out:
    received = XMODEM(getc, putc).recv(out, crc_mode=int(sys.argv[2]), timeout=2, retry=8, delay=0)
if received is None:
    sys.exit(1)
