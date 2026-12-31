"""Independent ymodem==1.5.3 receiver, an owned synthetic PTY only."""
import os,pty,tty,select,time,sys,logging,json,pathlib
from ymodem.Socket import ModemSocket
from ymodem.Protocol import ProtocolStyleManagement
root=pathlib.Path(sys.argv[1]);style=int(sys.argv[2]);assert root.is_dir() and not list(root.iterdir())
m,s=pty.openpty();tty.setraw(s);print(os.ttyname(s),flush=True)
assert sys.stdin.readline().strip()=='go'
def read(n,timeout=1):
 out=b'';deadline=time.monotonic()+timeout
 while len(out)<n:
  rr,_,_=select.select([m],[],[],max(0,deadline-time.monotonic()))
  if not rr:break
  out+=os.read(m,n-len(out))
 return out
responses=[]
def write(data,timeout=1):
 responses.append(bytes(data).hex());return os.write(m,data)
styles=ProtocolStyleManagement().get_available_styles()
try:
 modem=ModemSocket(read,write,style_id=styles[style]); ok=modem.recv(str(root));print(json.dumps({'ok':ok,'responses':len(responses),'files':[x.name for x in root.iterdir()]}),flush=True); assert ok; time.sleep(1)
finally:os.close(m);os.close(s)
