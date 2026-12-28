"""Disposable synthetic localhost only; no user files, no subprocess/shell."""
import argparse,base64,hashlib,json,os,pathlib,queue,socket,stat,threading,time
import paramiko
p=argparse.ArgumentParser()
p.add_argument('--state',required=True);p.add_argument('--nonce',required=True)
p.add_argument('--quickbar-nonce');p.add_argument('--tx-only');p.add_argument('--sftp-root',required=True)
a=p.parse_args()
state=pathlib.Path(a.state); root=pathlib.Path(a.sftp_root).resolve(strict=True)
assert root.is_dir() and root.name=='sftp-peer-root' and root.parent==state.parent.resolve()
assert not root.is_symlink()
user=os.environ['SMOKE_USER'];password=os.environ['SMOKE_PASSWORD']
events=[];lock=threading.RLock();port=0; shells={}; next_shell=0
key=paramiko.ECDSAKey.generate()
def report():
 with lock:
  tmp=state.with_suffix('.tmp')
  tmp.write_text(json.dumps({'port':port,'keyType':key.get_name(),'digest':base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode(),'events':events,'shells':shells}))
  for attempt in range(50):
   try:os.replace(tmp,state);break
   except PermissionError:
    if attempt==49:raise
    time.sleep(.02)
def add(event):
 with lock:
  events.append(event);report()
class Server(paramiko.ServerInterface):
 def get_allowed_auths(self,username):return 'password'
 def check_auth_password(self,username,attempt):
  if username==user and attempt==password:add('password-auth');return paramiko.AUTH_SUCCESSFUL
  add('rejected-auth');return paramiko.AUTH_FAILED
 def check_channel_request(self,kind,chanid):
  if kind=='session':add('session-channel');return paramiko.OPEN_SUCCEEDED
  return paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED
 def check_channel_pty_request(self,*args):add('pty');return True
 def check_channel_shell_request(self,channel):
  global next_shell
  with lock:
   next_shell+=1; sid=str(next_shell).zfill(3)
   shells[sid]={'sent':0,'active':True,'echoes':0}
  add('shell')
  threading.Thread(target=self.handle_shell,args=(channel,sid),daemon=True).start()
  return True
 def handle_shell(self,channel,sid):
  try:
   time.sleep(.1);channel.settimeout(.12)
   channel.sendall(b'SYNTHETIC-SSH-READY\r\n');add('ready-sent')
   buf=b'';echoed=False;deadline=time.monotonic()+720
   last=0
   while time.monotonic()<deadline and not channel.closed:
    now=time.monotonic()
    if now-last>=.5:
     with lock:seq=shells[sid]['sent']+1
     payload=f'WDHB:{sid}:{seq:06d}\r\n'.encode()
     channel.sendall(payload)
     with lock:
      shells[sid]['sent']=seq
      if seq%4==0:report()
     last=now
    try:data=channel.recv(1024)
    except socket.timeout:continue
    if not data:break
    if not echoed:
     buf+=data
     if a.nonce.encode() in buf:
      add('nonce-received');channel.sendall(('ECHO:'+a.nonce+'\r\n').encode());add('echo-sent')
      with lock:shells[sid]['echoes']+=1;report()
      echoed=True
     elif len(buf)>4096:buf=buf[-1024:]
  except (OSError,EOFError,socket.timeout):pass
  finally:
   channel.close()
   with lock:shells[sid]['active']=False;add('shell-closed')
def worker(conn):
 t=paramiko.Transport(conn)
 try:
  t.add_server_key(key);t.start_server(server=Server())
  channels=[]
  while t.is_active():
   c=t.accept(.5)
   if c:channels.append(c)
 finally:t.close()
with socket.socket() as listener:
 listener.bind(('127.0.0.1',0));listener.listen(16);listener.settimeout(.5);port=listener.getsockname()[1];report()
 deadline=time.monotonic()+900
 while time.monotonic()<deadline:
  try:conn,_=listener.accept()
  except socket.timeout:continue
  threading.Thread(target=worker,args=(conn,),daemon=True).start()
