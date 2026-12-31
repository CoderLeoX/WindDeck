"""Disposable real loopback SSH endpoint. Never executes a command; no external binding."""
import argparse, base64, hashlib, json, os, pathlib, socket, threading, time
import paramiko
p=argparse.ArgumentParser();p.add_argument('--state',required=True);p.add_argument('--control',required=True);p.add_argument('--nonce',required=True);args=p.parse_args()
state=pathlib.Path(args.state);control=pathlib.Path(args.control)
user=os.environ['SMOKE_USER'];password=os.environ['SMOKE_PASSWORD'];key=paramiko.ECDSAKey.generate();lock=threading.RLock();sessions={};ports={};counts={};threads=[]
def now():return time.time()
# Coalesce witness I/O onto its own thread. No Windows filesystem calls or
# retry sleeps are allowed under the peer send lock.
wake=threading.Event();shutdown=threading.Event()
diagnostics={'maxPublishSeconds':0,'maxPublishRetries':0,'published':0}
def report():wake.set()
def publish():
 while True:
  if not wake.wait(.05):continue
  wake.clear()
  with lock:
   snapshot={'keyType':key.get_name(),'digest':base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode(),'ports':dict(ports),'diagnostics':dict(diagnostics),'sessions':{k:{'events':list(v['events']),'txBytes':v['txBytes'],'closed':v['closed'],'rx':v['rx'],'sentBytes':v['sentBytes'],'sentSHA256':v['digest'].hexdigest(),'paused':v['paused'],'postStopSent':v['postStopSent'],'firstSent':v['firstSent'],'lastSent':v['lastSent'],'maxSendGapSeconds':v['maxSendGapSeconds'],'maxSendallSeconds':v['maxSendallSeconds'],'maxLockWaitSeconds':v['maxLockWaitSeconds']} for k,v in sessions.items()}}
  begin=time.monotonic();tmp=state.with_suffix('.tmp');tmp.write_text(json.dumps(snapshot))
  for attempt in range(50):
   try:os.replace(tmp,state);break
   except PermissionError:
    if attempt==49:raise
    time.sleep(.02)
  diagnostics['maxPublishSeconds']=max(diagnostics['maxPublishSeconds'],time.monotonic()-begin)
  diagnostics['maxPublishRetries']=max(diagnostics['maxPublishRetries'],attempt);diagnostics['published']+=1
  if shutdown.is_set() and not wake.is_set():break
def read_control():
 try:return control.read_text().strip()
 except (FileNotFoundError,PermissionError):return ''
def add(s,e):
 with lock:sessions[s]['events'].append(e);report()
class Server(paramiko.ServerInterface):
 def __init__(self,s):self.s=s;self.shell=threading.Event()
 def get_allowed_auths(self,username):return 'password'
 def check_auth_password(self,username,attempt):
  if username==user and attempt==password:add(self.s,'password-auth');return paramiko.AUTH_SUCCESSFUL
  add(self.s,'rejected-auth');return paramiko.AUTH_FAILED
 def check_channel_request(self,kind,chanid):
  if kind=='session':add(self.s,'session-channel');return paramiko.OPEN_SUCCEEDED
  return paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED
 def check_channel_pty_request(self,*_):add(self.s,'pty');return True
 def check_channel_shell_request(self,channel):add(self.s,'shell');self.shell.set();return True
 def check_channel_window_change_request(self,*_):return True
 def check_channel_exec_request(self,*_):add(self.s,'unexpected-exec');return False

def send(ch,s,post=False):
 with lock:seq=sessions[s]['rx']+1
 header=('WD_SOAK_%s_%06d_%s_'%(s,seq,args.nonce)).encode('ascii')
 # Fixed 512-byte UTF-8 frames divide the 1MiB RAW cap exactly.
 scalar="中文🙂é".encode("utf-8")
 data=header+scalar+b'.'*(512-len(header)-len(scalar)-2)+b'\r\n'
 assert len(data)==512
 t0=time.monotonic();split=len(header)+1;ch.sendall(data[:split]);time.sleep(.002);ch.sendall(data[split:]);sendall=time.monotonic()-t0;t0=time.monotonic()
 with lock:
  waited=time.monotonic()-t0;v=sessions[s];v['maxSendallSeconds']=max(v['maxSendallSeconds'],sendall);v['maxLockWaitSeconds']=max(v['maxLockWaitSeconds'],waited);v['rx']=seq;v['sentBytes']+=len(data);v['digest'].update(data);t=now();v['maxSendGapSeconds']=max(v['maxSendGapSeconds'],t-v['lastSent']) if v['lastSent'] and not post else v['maxSendGapSeconds'];v['lastSent']=t;v['firstSent']=v['firstSent'] or v['lastSent'];v['postStopSent']=v['postStopSent'] or post;report()
def serve(conn,s):
 t=None
 try:
  t=paramiko.Transport(conn);t.add_server_key(key);server=Server(s);t.start_server(server=server);ch=t.accept(30)
  if ch is None or not server.shell.wait(30):raise RuntimeError('missing shell')
  ch.settimeout(.05);add(s,'ready-sent');next_rx=time.monotonic()+.5
  while t.is_active():
   command=read_control()
   if command=='STOP':break
   paused=command in ('PAUSE_ALL','POSTSTOP') or command=='PAUSE_'+s
   with lock:
    if sessions[s]['paused']!=paused:sessions[s]['paused']=paused;report()
   if command=='POSTSTOP' and not sessions[s]['postStopSent']:send(ch,s,True)
   if not paused and time.monotonic()>=next_rx:
    send(ch,s);next_rx=time.monotonic()+.25
   try:data=ch.recv(65536)
   except socket.timeout:continue
   if not data:break
   with lock:
    sessions[s]['txBytes']+=len(data);report()
    if sessions[s]['txBytes']>0:raise RuntimeError('unexpected application TX; fixture never executes commands')
 except (EOFError,ConnectionResetError,ConnectionAbortedError):
  # The application deliberately closes only paused channels during the test.
  if not sessions[s]['paused']:add(s,'peer-error:unplanned-close')
 except Exception as e:add(s,'peer-error:'+type(e).__name__)
 finally:
  if t:t.close()
  with lock:sessions[s]['closed']=True;report()
  conn.close()
def listen(sock,label):
 while read_control()!='STOP':
  try:conn,_=sock.accept()
  except socket.timeout:continue
  with lock:
   counts[label]+=1;s=label+str(counts[label]);sessions[s]={'events':[],'txBytes':0,'closed':False,'rx':0,'sentBytes':0,'digest':hashlib.sha256(),'paused':False,'postStopSent':False,'firstSent':None,'lastSent':None,'maxSendGapSeconds':0,'maxSendallSeconds':0,'maxLockWaitSeconds':0};report()
  th=threading.Thread(target=serve,args=(conn,s),daemon=True);threads.append(th);th.start()
 sock.close()
listeners=[]
for label in ('A','B','C'):
 sock=socket.socket();sock.bind(('127.0.0.1',0));sock.listen(8);sock.settimeout(.2);ports[label]=sock.getsockname()[1];counts[label]=0;listeners.append((sock,label))
publisher=threading.Thread(target=publish,daemon=True);publisher.start();report()
for x in listeners:
 th=threading.Thread(target=listen,args=x,daemon=True);th.start()
while read_control()!='STOP':time.sleep(.1)
for th in threads:th.join(timeout=2)

shutdown.set();report();publisher.join(timeout=3)
assert not publisher.is_alive(), 'witness publisher did not close'
