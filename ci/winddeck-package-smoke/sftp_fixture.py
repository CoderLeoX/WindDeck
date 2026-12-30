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
events=[];lock=threading.RLock();port=0
key=paramiko.ECDSAKey.generate()
def report():
 with lock:
  tmp=state.with_suffix('.tmp')
  tmp.write_text(json.dumps({'port':port,'keyType':key.get_name(),'digest':base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode(),'events':events}))
  for attempt in range(50):
   try:os.replace(tmp,state);break
   except PermissionError:
    if attempt==49:raise
    time.sleep(.02)
def add(event):
 with lock:
  events.append(event);report()
def mapped(path):
 # These names are seeded by the test; never serve arbitrary host paths.
 name=path.lstrip('/')
 if not name:return root
 if '/' in name or '\\' in name or ':' in name or name in ('.','..') or '\x00' in name:raise OSError(13,'fixture refuses path')
 if name not in {'remote-source.bin','remote-collision.bin','upload-copy.bin','cancel-upload.bin','nav-a','nav-b','nav-slow'}:raise OSError(13,'fixture refuses name')
 x=root/name
 if x.is_symlink():raise OSError(13,'fixture refuses link')
 return x
def fail(e):return paramiko.SFTPServer.convert_errno(e.errno or 5)
class PeerSFTP(paramiko.SFTPServerInterface):
 def canonicalize(self,path):return '/' if path in ('','.','/') else '/'+mapped(path).name
 def list_folder(self,path):
  try:
   if path=='/nav-denied':
    add('nav-denied:'+path)
    return paramiko.SFTP_PERMISSION_DENIED
   directory=mapped(path)
   if directory not in {root,root/'nav-a',root/'nav-b',root/'nav-slow'} or not directory.is_dir():return paramiko.SFTP_PERMISSION_DENIED
   if directory==root/'nav-slow':
    add('nav-pending:/nav-slow')
    release=state.parent/'nav-release'
    until=time.monotonic()+12
    while time.monotonic()<until and not release.is_file():time.sleep(.025)
    if not release.is_file():return paramiko.SFTP_FAILURE
   add('nav-list:'+('/' if directory==root else '/'+directory.name))
   out=[]
   for x in sorted(directory.iterdir()):
    if not x.is_symlink() and (x.is_file() or (directory==root and x.name in {'nav-a','nav-b','nav-slow'} and x.is_dir())):
     at=paramiko.SFTPAttributes.from_stat(x.stat());at.filename=x.name;out.append(at)
   return out
  except OSError as e:return fail(e)
 def stat(self,path):
  try:return paramiko.SFTPAttributes.from_stat(mapped(path).stat())
  except OSError as e:return fail(e)
 lstat=stat
 def open(self,path,flags,attr):
  try:
   name=mapped(path)
   if name==root or name.name in {'nav-a','nav-b','nav-slow'}:return paramiko.SFTP_PERMISSION_DENIED
   # Only two dedicated fixture destinations allow mutation. For existing
   # collision the real O_EXCL behavior is exercised (not simulated).
   if flags & (os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC):
    if name.name not in {'remote-collision.bin','upload-copy.bin','cancel-upload.bin'}:return paramiko.SFTP_PERMISSION_DENIED
    add('sftp-write:'+name.name+':exclusive='+str(bool(flags&os.O_EXCL)).lower())
   else:add('sftp-read:'+name.name)
   fd=os.open(name,flags|getattr(os,'O_BINARY',0),0o600)
   h=paramiko.SFTPHandle(flags)
   mode='r+b' if flags&os.O_RDWR else 'wb' if flags&os.O_WRONLY else 'rb'
   f=os.fdopen(fd,mode)
   if flags&os.O_RDWR:h.readfile=f;h.writefile=f
   elif flags&os.O_WRONLY:h.writefile=f
   else:h.readfile=f
   return h
  except OSError as e:return fail(e)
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
  add('shell')
  threading.Thread(target=self.handle_shell,args=(channel,),daemon=True).start()
  return True
 def handle_shell(self,channel):
  try:
   time.sleep(.1);channel.settimeout(.5)
   channel.sendall(b'SYNTHETIC-SSH-READY\r\n');add('ready-sent')
   buf=b'';echoed=False;deadline=time.monotonic()+240
   while time.monotonic()<deadline and not channel.closed:
    try:data=channel.recv(1024)
    except socket.timeout:continue
    if not data:break
    if not echoed:
     buf+=data
     if a.nonce.encode() in buf:
      add('nonce-received');channel.sendall(('ECHO:'+a.nonce+'\r\n').encode());add('echo-sent');echoed=True
      tail=buf.split(a.nonce.encode(),1)[1]
      if tail:add('shell-rx:'+tail.hex())
     elif len(buf)>4096:raise RuntimeError('unexpected fixture input')
    else:add('shell-rx:'+data.hex())
  finally:
   channel.close();add('shell-closed')
def worker(conn):
 t=paramiko.Transport(conn)
 try:
  t.add_server_key(key)
  t.set_subsystem_handler('sftp',paramiko.SFTPServer,PeerSFTP)
  t.start_server(server=Server())
  channels=[]
  while t.is_active():
   c=t.accept(.5)
   if c:channels.append(c)
 finally:t.close()
with socket.socket() as listener:
 listener.bind(('127.0.0.1',0));listener.listen(4);listener.settimeout(.5);port=listener.getsockname()[1];report()
 deadline=time.monotonic()+300
 while time.monotonic()<deadline:
  try:conn,_=listener.accept()
  except socket.timeout:continue
  threading.Thread(target=worker,args=(conn,),daemon=True).start()
