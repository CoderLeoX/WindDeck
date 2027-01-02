"""Opt-in actual public lrzsz rz batch peer; generated files and owned pipes.

LRZSZ_RZ=/usr/bin/rz python3 tabby-serial/tests/native/zmodemBatchLrzszReceiverInterop.py

Uses Node24+ and Python3. No peer binary is distributed; no physical serial
port, remote command, or user files. The receiver directory is disposable.
"""
import hashlib
import json
import os
import pathlib
import select
import subprocess
import tempfile
import time
HERE=pathlib.Path(__file__).resolve().parent
PEER=pathlib.Path(os.environ["LRZSZ_RZ"]).resolve(strict=True)
assert PEER.is_file() and os.access(PEER,os.X_OK)
def sha(b):
    return hashlib.sha256(b).hexdigest()
def run(root,width,protect,fragment):
    case=root/f"{width}-{protect}-{fragment}";case.mkdir()
    names=["first.bin","second.bin","third.bin"];sizes=[1025,4097,16385]
    if protect:(case/"second.bin").write_bytes(b"PRESERVE")
    app=subprocess.Popen(["node",str(HERE/"zmodemSourceBatchSenderPeer.mjs"),str(fragment),str(width)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    peer=subprocess.Popen([str(PEER),"-b","-q","-p","-R"],cwd=case,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    tx=0;rx=0;deadline=time.monotonic()+24
    try:
        while time.monotonic()<deadline and app.poll() is None:
            ready,_,_=select.select([app.stdout,peer.stdout],[],[],.1)
            if app.stdout in ready:
                data=os.read(app.stdout.fileno(),65536)
                if data:tx+=len(data);peer.stdin.write(data);peer.stdin.flush()
            if peer.stdout in ready:
                data=os.read(peer.stdout.fileno(),65536)
                if data:rx+=len(data);app.stdin.write(data);app.stdin.flush()
        assert app.poll() is not None,"sender timeout"
        if protect:
            # The product quarantines rather than injecting cancel bytes.
            # Stop the owned test peer after the expected refusal.
            if peer.poll() is None:peer.kill()
            peer.wait(timeout=3)
        else:peer.wait(timeout=3)
        lines=app.stderr.read().decode().splitlines()
        result=json.loads(next(x[10:] for x in lines if x.startswith("WD_RESULT ")))
        actual={p.name:sha(p.read_bytes()) for p in case.iterdir() if p.is_file()}
        expected={name:sha(bytes((i*71+13+j*17)&255 for i in range(sizes[j]))) for j,name in enumerate(names)}
        if protect:
            assert app.returncode!=0 and result["status"]=="failed" and result["requiresClose"] and result["acknowledged"]==1025
            assert "protected" in result["error"],result
            assert actual=={"first.bin":expected["first.bin"],"second.bin":sha(b"PRESERVE")},actual
        else:
            assert app.returncode==0 and result==dict(status="success",acknowledged=sum(sizes),requiresClose=False)
            assert peer.returncode==0,peer.stderr.read()
            assert actual==expected,actual
        print(json.dumps(dict(width=width,protect=protect,fragment=fragment,result=result,peerExit=peer.returncode,
                              expected=expected,actual=actual,wireTX=tx,wireRX=rx)),flush=True)
    finally:
        for child in (app,peer):
            if child.poll() is None:child.kill();child.wait()
if __name__=="__main__":
    print(json.dumps(dict(peerSHA256=sha(PEER.read_bytes()),peer=PEER.name)),flush=True)
    with tempfile.TemporaryDirectory(prefix="winddeck-zbatch-") as path:
        for width in (16,32):
            for protect in (False,True):run(pathlib.Path(path),width,protect,1 if width==16 else 7)
    print(json.dumps(dict(passed=4,cases=4)),flush=True)
