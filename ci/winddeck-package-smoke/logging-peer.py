"""Disposable Windows SSH peer. Captures manual TX; never executes a command."""
import argparse,base64,hashlib,json,os,pathlib,socket,threading,time
import paramiko
p=argparse.ArgumentParser();p.add_argument('--state',required=True);p.add_argument('--control',required=True);p.add_argument('--nonce',required=True);args=p.parse_args()
state=pathlib.Path(args.state);control=pathlib.Path(args.control)
user=os.environ['SMOKE_USER'];password=os.environ['SMOKE_PASSWORD'];key=paramiko.ECDSAKey.generate();lock=threading.RLock();sessions={};ports={};counts={};threads=[]
def report():
 with lock:
  tmp=state.with_suffix('.tmp');tmp.write_text(json.dumps({'keyType':key.get_name(),'digest':base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode(),'ports':ports,'sessions':{k:{'events':v['events'],'tx':base64.b64encode(v['tx']).decode(),'closed':v['closed'],'rx':v['rx'],'burst':v.get('burst',[])} for k,v in sessions.items()}}))
  for attempt in range(50):
   try:os.replace(tmp,state);break
   except PermissionError:
    if attempt==49:raise
    time.sleep(.02)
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
def serve(conn,s):
 t=None
 try:
  t=paramiko.Transport(conn);t.add_server_key(key);server=Server(s);t.start_server(server=server);ch=t.accept(30)
  if ch is None or not server.shell.wait(30):raise RuntimeError('missing shell')
  ch.settimeout(.05);add(s,'ready-sent')
  next_rx=0
  seen_bursts=set()
  while t.is_active():
   if control.exists() and control.read_text().strip()=='STOP':break
   if control.exists() and control.read_text().strip()=='RX_RUN' and time.monotonic()>=next_rx:
    with lock:seq=sessions[s]['rx']+1
    ch.sendall(('WD_RX_%s_%05d\r\n'%(s,seq)).encode())
    with lock:sessions[s]['rx']=seq;report()
    next_rx=time.monotonic()+(.01 if seq<100 else .15)
   # Test-only deterministic RX; a command may be held in the control file, but
   # a session sends each named burst only once. Never execute remote TX.
   mode=control.read_text().strip() if control.exists() else ''
   if mode.startswith('BURST:') and mode not in seen_bursts:
    _,label,n=mode.split(':');n=int(n)
    if not label.isalnum() or n<1 or n>768:raise RuntimeError('bad burst request')
    seen_bursts.add(mode);digest=hashlib.sha256();total=0
    for i in range(n):
     prefix=('WD_BURST_%s_%s_%05d:'%(s,label,i)).encode()
     length=4096-len(prefix)-2
     data=prefix+('中'.encode('utf8')*(length//3))+b'x'*(length%3)+b'\r\n'
     ch.sendall(data);digest.update(data);total+=len(data)
     time.sleep(.015) # keep below recording worst-case UTF-8/timestamp queue budget
    with lock:
     sessions[s].setdefault('burst',[]).append({'label':label,'lines':n,'bytes':total,'sha256':digest.hexdigest()});report()
   try:data=ch.recv(65536)
   except socket.timeout:continue
   if not data:break
   with lock:
    sessions[s]['tx']+=data
    if len(sessions[s]['tx'])>65536:raise RuntimeError('too much TX')
    report()
 except Exception as e:add(s,'peer-error:'+type(e).__name__)
 finally:
  if t:t.close()
  with lock:sessions[s]['closed']=True;report()
  conn.close()
def listen(sock,label):
 while not(control.exists() and control.read_text().strip()=='STOP'):
  try:conn,_=sock.accept()
  except socket.timeout:continue
  with lock:
   counts[label]+=1;s=label+str(counts[label]);sessions[s]={'events':[],'tx':b'','closed':False,'rx':0};report()
  th=threading.Thread(target=serve,args=(conn,s),daemon=True);threads.append(th);th.start()
 sock.close()
listeners=[]
for label in ('A','B'):
 sock=socket.socket();sock.bind(('127.0.0.1',0));sock.listen(8);sock.settimeout(.2);ports[label]=sock.getsockname()[1];counts[label]=0;listeners.append((sock,label))
report()
for x in listeners:
 th=threading.Thread(target=listen,args=x,daemon=True);th.start()
while not(control.exists() and control.read_text().strip()=='STOP'):time.sleep(.1)
for th in threads:th.join(timeout=2)
