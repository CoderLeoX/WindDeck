import os, sys, pty, tty, select, time, logging, hashlib
from xmodem import XMODEM
logging.disable(logging.CRITICAL)
master, slave=pty.openpty()
tty.setraw(slave)
print(os.ttyname(slave), flush=True)
assert sys.stdin.readline().strip()=='GO'
def getc(count, timeout=1):
    out=bytearray(); deadline=time.monotonic()+timeout
    while len(out)<count:
        if not select.select([master],[],[],max(0,deadline-time.monotonic()))[0]: return bytes(out) if out else None
        chunk=os.read(master,count-len(out))
        if not chunk:return bytes(out) if out else None
        out+=chunk
    return bytes(out)
def putc(data,timeout=1):
    total=0
    while total<len(data):total+=os.write(master,data[total:])
    return total
if len(sys.argv)>3 and sys.argv[3]=='send':
    with open(sys.argv[1],'rb') as source:
        assert XMODEM(getc,putc,mode='xmodem1k' if int(sys.argv[2]) else 'xmodem').send(source,timeout=2,retry=8,quiet=True)
    with open(sys.argv[1],'rb') as f:
        payload=f.read()
        print('PEER '+str(len(payload))+' '+hashlib.sha256(payload).hexdigest(),flush=True)
else:
    with open(sys.argv[1],'wb') as out:
        n=XMODEM(getc,putc).recv(out,crc_mode=int(sys.argv[2]),timeout=2,retry=8,delay=0)
    assert n is not None
    with open(sys.argv[1],'rb') as f: print('PEER '+str(n)+' '+hashlib.sha256(f.read()).hexdigest(),flush=True)
# permit last ACK to drain before closing pty
time.sleep(0.2)
os.close(master);os.close(slave)
