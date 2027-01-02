"""Opt-in actual independent public lrzsz sz peer with owned pipes only.

Usage (Node24+ and Python3):
  LRZSZ_SZ=/usr/bin/sz python3 tabby-serial/tests/native/zmodemLrzszSenderInterop.py

Peer dependency remains external; no lrzsz source/binary is distributed.
No physical serial port or remote command. All data is deterministic and
created in a temporary test directory. Passes explicit CRC16/32 + escape +
initial handshake loss and final OO loss (fail closed, no successful receipt).
"""
import binascii
import hashlib
import json
import os
import pathlib
import select
import subprocess
import tempfile
import time

HERE = pathlib.Path(__file__).resolve().parent
PEER = pathlib.Path(os.environ["LRZSZ_SZ"]).resolve(strict=True)
assert PEER.is_file() and os.access(PEER, os.X_OK)
def sha(data):
    return hashlib.sha256(data).hexdigest()
def header_chunks(data):
    """Parse receiver control bytes, independently check their CRC16."""
    count=0
    while count+20 <= len(data):
        assert data[count:count+4]==b"**\x18B"
        h=bytes.fromhex(bytes(data[count+4:count+18]).decode())
        assert binascii.crc_hqx(h[:5],0)==int.from_bytes(h[5:],"big")
        assert data[count+18:count+20]==b"\r\n"
        t=h[0];value=int.from_bytes(h[1:5],"little")
        n=20 if t in (3,8) else 21
        if len(data)<count+n: break
        if n==21:assert data[count+20]==17
        yield t,value,bytes(data[count:count+n])
        count+=n

def run(root,width,escaped,drop,fragment):
    case=root/f"{width}-{escaped}-{drop}-{fragment}"
    case.mkdir()
    payload=bytes((i*71+13)&255 for i in range(4097))
    (case/"peer-source.bin").write_bytes(payload)
    args=[str(PEER),"-b","-q"]+(["-o"] if width==16 else [])+(["-e"] if escaped else [])+["peer-source.bin"]
    app=subprocess.Popen(["node",str(HERE/"zmodemSourceReceiverPeer.mjs"),str(fragment)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    peer=subprocess.Popen(args,cwd=case,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    rx=bytearray();tx=bytearray();pending=bytearray();headers=[];dropped=bytearray();final_sent=False
    deadline=time.monotonic()+18
    try:
        while time.monotonic()<deadline and app.poll() is None:
            ready,_,_=select.select([app.stdout,peer.stdout],[],[],.1)
            if app.stdout in ready:
                data=os.read(app.stdout.fileno(),65536)
                pending.extend(data);tx.extend(data)
                consumed=0
                for typ,pos,raw in header_chunks(pending):
                    consumed+=len(raw)
                    assert typ in (1,3,8,9)
                    headers.append([typ,pos])
                    if drop=="init" and len(headers)==1:
                        assert typ==1;dropped.extend(raw)
                    else:
                        peer.stdin.write(raw);peer.stdin.flush()
                    if typ==8:final_sent=True
                del pending[:consumed]
            if peer.stdout in ready:
                data=os.read(peer.stdout.fileno(),65536)
                if data:
                    rx.extend(data)
                    if drop=="oo" and final_sent:dropped.extend(data)
                    else:
                        app.stdin.write(data);app.stdin.flush()
        assert app.poll() is not None,"receiver timeout"
        assert not pending,"partial control header"
        peer.wait(timeout=3)
        app_lines=app.stderr.read().decode().splitlines()
        result=json.loads(next(x[10:] for x in app_lines if x.startswith("WD_RESULT ")))
        assert peer.returncode==0,peer.stderr.read()
        assert rx.endswith(b"OO"),"peer did not actually emit OO"
        expected=sha(payload)
        if drop=="oo":
            assert bytes(dropped)==b"OO"
            assert app.returncode!=0 and result["status"]=="failed" and result["requiresClose"] and "bytes" not in result
        else:
            assert app.returncode==0 and result==dict(status="success",size=len(payload),sha256=expected,requiresClose=False)
            if drop=="init":assert bytes(dropped).startswith(b"**\x18B01")
            else:assert not dropped
        assert [h[0] for h in headers].count(1)==(3 if drop=="init" else 2),headers
        if escaped:assert [3,1] in headers,headers
        evidence=dict(width=width,escaped=escaped,drop=drop,fragment=fragment,expectedSHA256=expected,peerExit=peer.returncode,
                      rxBytes=len(rx),txBytes=len(tx),droppedBytes=len(dropped),headers=headers,result=result)
        print(json.dumps(evidence),flush=True)
        return evidence
    finally:
        for child in (app,peer):
            if child.poll() is None:child.kill();child.wait()

if __name__=="__main__":
    print(json.dumps(dict(peerSHA256=sha(PEER.read_bytes()),peer=PEER.name)),flush=True)
    with tempfile.TemporaryDirectory(prefix="winddeck-zrx-interop-") as path:
        root=pathlib.Path(path)
        evidence=[run(root,w,e,d,1 if w==16 else 7) for w in (16,32) for e in (False,True) for d in ("none","init","oo")]
    print(json.dumps(dict(passed=len(evidence),cases=len(evidence))),flush=True)
