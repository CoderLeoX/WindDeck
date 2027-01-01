"""Independent bounded synthetic receiver wire ledger, Python stdlib only."""
import binascii
import hashlib
import json
import struct
import zlib

DATA = bytes((i * 67 + 11) & 255 for i in range(1024)) + b'\x1a'
META = b'synthetic.bin\x001025 0 0 0\x00'
def fcs(data, width):
    return struct.pack('>H', binascii.crc_hqx(data, 0)) if width == 16 else struct.pack('<I', zlib.crc32(data))
def body(typ, value):
    return struct.pack('<BI', typ, value)
def esc(data):
    encoded = bytearray()
    for n in data:
        if n in (127,255):
            encoded.extend((24,108 if n == 127 else 109))
        elif (n & 0x60) == 0:
            encoded.extend((24,n ^ 0x40))
        else:
            encoded.append(n)
    return bytes(encoded)
def binary(typ, val, width, data):
    h=body(typ,val)
    return bytes((42,24,65 if width == 16 else 67)) + esc(h+fcs(h,width)) + esc(data) + b'\x18k' + esc(fcs(data+b'k',width)) + b'\x11'
def hexh(typ, val=0):
    h=body(typ,val)
    return b'**\x18B' + (h+fcs(h,16)).hex().encode() + b'\r\n' + (b'' if typ in (3,8) else b'\x11')
def plan(name):
    width=16 if name == 'rewind-crc16' else 32
    init=hexh(1,0 if width == 16 else 0x20000000)
    def step(out,reply=b'',offset=None,accepted=None,delay=0):
        return dict(out=list(out),rx=list(reply),offset=offset,accepted=list(accepted) if accepted is not None else None,delay=delay)
    meta=binary(4,0x01070000,width,META)
    if name == 'protect':
        return dict(init=list(init),steps=[step(meta,hexh(5))],width=width,complete=False)
    steps=[step(meta,hexh(9))]
    a,b=DATA[:1024],DATA[1024:]
    da,db=binary(10,0,width,a),binary(10,1024,width,b)
    if name in ('rewind-crc16','rewind-crc32'):
        # Model corruption in transit after exact sender frame verification.
        steps.extend([step(da,hexh(9,0),0),step(da,hexh(9,0),0)])
    steps.append(step(da,hexh(3,1024)+(hexh(3,1024) if name=='rewind-crc32' else b''),0,a))
    # A lost data ACK is modeled by receiver timeout sending ZRPOS at the
    # actual already-persisted byte count, without a fabricated ACK.
    steps.append(step(db,hexh(9,1025) if name=='rewind-crc32' else hexh(3,1025),1024,b,180 if name=='rewind-crc32' else 0))
    steps.extend([step(hexh(11,1025),init),step(hexh(8),hexh(8)),step(b'OO')])
    return dict(init=list(init),steps=steps,width=width,complete=True)
if __name__ == '__main__':
    print(json.dumps(dict(payload=list(DATA),sha=hashlib.sha256(DATA).hexdigest(),plans={n:plan(n) for n in ('rewind-crc16','rewind-crc32','protect','cancel-button','cancel-ctrlc','late','drain-failure')}),separators=(',',':')))
