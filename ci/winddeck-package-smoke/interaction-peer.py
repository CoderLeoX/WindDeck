"""Disposable Windows SSH peer. Captures manual TX; never executes a command."""
import argparse,base64,hashlib,json,os,pathlib,socket,threading,time
import paramiko
p=argparse.ArgumentParser();p.add_argument('--state',required=True);p.add_argument('--control',required=True);p.add_argument('--nonce',required=True);args=p.parse_args()
state=pathlib.Path(args.state);control=pathlib.Path(args.control)
user=os.environ['SMOKE_USER'];password=os.environ['SMOKE_PASSWORD'];key=paramiko.ECDSAKey.generate();lock=threading.RLock();sessions={};ports={};counts={};threads=[]
def report():
 with lock:
  tmp=state.with_suffix('.tmp');tmp.write_text(json.dumps({'keyType':key.get_name(),'digest':base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode(),'ports':ports,'sessions':{k:{'events':v['events'],'tx':base64.b64encode(v['tx']).decode(),'closed':v['closed'],'rx':v['rx'],'searchPaused':v['searchPaused']} for k,v in sessions.items()}}))
  for attempt in range(50):
   try:os.replace(tmp,state);break
   except PermissionError:
    if attempt==49:raise
    time.sleep(.02)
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
def serve(conn,s):
 t=None
 try:
  t=paramiko.Transport(conn);t.add_server_key(key);server=Server(s);t.start_server(server=server);ch=t.accept(30)
  if ch is None or not server.shell.wait(30):raise RuntimeError('missing shell')
  ch.settimeout(.05);ch.sendall(b'\x1b[?2004h');add(s,'ready-sent')
  next_rx=0
  search_paused=False
  while t.is_active():
   command=read_control()
   if command=='STOP':break
   if command=='RC33_CLOSE_'+s:add(s,'rc33-explicit-peer-disconnect');break
   # Exact terminal mode witness for independent clipboard fixture. This is
   # never a shell command, only display-mode bytes sent by the synthetic peer.
   if command.startswith('CLIP_MODE_'+s+'_'):
    mode=command.rsplit('_',1)[-1];event='rc33-clip-'+mode
    if event not in sessions[s]['events']:
     if mode=='raw':ch.sendall(b'\x1b[?1049l\x1b[?2004l')
     elif mode=='bracketed':ch.sendall(b'\x1b[?2004h')
     elif mode=='alternate':ch.sendall(b'\x1b[?2004l\x1b[?1049h')
     elif mode=='normal':ch.sendall(b'\x1b[?1049l\x1b[?2004h')
     else:raise RuntimeError('invalid clipboard fixture mode')
     ch.sendall(('WD_CLIP_MODE_'+s+'_'+mode+'\r\n').encode('ascii'));add(s,event)

   # Only synthetic A1's outgoing marker stream pauses. ACK is published
   # after previous send/report has completed; receive/TX and other peers
   # stay live. Ignore transient empty control-file reads during replacement.
   if s=='A1' and command in ('PAUSE_SEARCH_A1','RESUME_SEARCH_A1'):
    paused=command=='PAUSE_SEARCH_A1'
    if paused!=search_paused:
     search_paused=paused
     with lock:sessions[s]['searchPaused']=paused;report()
   # RC20 purely synthetic, explicitly scoped UTF-8 boundary injection.
   # Initial ACK freezes this peer while sibling RX and all TX stay active.
   if command=='PAUSE_UTF8_'+s and not search_paused:
    search_paused=True
    with lock:sessions[s]['searchPaused']=True;report()
   # RC26 explicit bounded persisted-tail Find data, only the paused
   # synthetic peer. Preserve the original boundary test below.
   if command=='LOG_FIND_'+s and search_paused and 'log-find-sent' not in sessions[s]['events']:
    payload=b'A'*73728+('\r\nWD_LOG_FIND_中文🙂\r\n').encode('utf-8')
    for offset in range(0,len(payload),8192):ch.sendall(payload[offset:offset+8192])
    add(s,'log-find-sent')
   if command.startswith('WRITE_UTF8_'+s+'_') and search_paused and 'utf8-sent' not in sessions[s]['events']:
    n=int(command.rsplit('_',1)[-1])
    if not 0<=n<1048576:raise RuntimeError('invalid isolated padding')
    while n:
     size=min(16384,n);ch.sendall(b'P'*size);n-=size;time.sleep(.04)
    payload='中文🙂\r\n'.encode('utf-8')
    ch.sendall(payload[:1]);time.sleep(.2);ch.sendall(payload[1:])
    add(s,'utf8-sent')
   # RC24 native logical RX record view: deterministic bounded synthetic
   # injection after that exact peer's normal stream has paused.
   if command.startswith('RXVIEW_'+s+'_') and search_paused:
    stage=command.rsplit('_',1)[-1]
    event='rxview-'+stage+'-sent'
    if stage in ('split','paused','bulk','fresh','find') and event not in sessions[s]['events']:
     if stage=='bulk':
      payload=''.join('WD_REC_%s_bulk_%04d\r\n'%(s,i) for i in range(1100)).encode('utf-8')
      for offset in range(0,len(payload),8192):ch.sendall(payload[offset:offset+8192])
     else:
      prefix=('WD_REC_%s_%s_'%(s,stage)).encode('ascii')
      payload='中文🙂\r\n'.encode('utf-8')
      ch.sendall(prefix+payload[:1]);time.sleep(.2);ch.sendall(payload[1:])
     add(s,event)
   if not search_paused and time.monotonic()>=next_rx:
    with lock:seq=sessions[s]['rx']+1
    ch.sendall(('WD_RX_%s_%05d\r\n'%(s,seq)).encode())
    with lock:sessions[s]['rx']=seq;report()
    next_rx=time.monotonic()+(.01 if seq<100 else .15)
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
 while read_control()!='STOP':
  try:conn,_=sock.accept()
  except socket.timeout:continue
  with lock:
   counts[label]+=1;s=label+str(counts[label]);sessions[s]={'events':[],'tx':b'','closed':False,'rx':0,'searchPaused':False};report()
  th=threading.Thread(target=serve,args=(conn,s),daemon=True);threads.append(th);th.start()
 sock.close()
listeners=[]
for label in ('A','B'):
 sock=socket.socket();sock.bind(('127.0.0.1',0));sock.listen(8);sock.settimeout(.2);ports[label]=sock.getsockname()[1];counts[label]=0;listeners.append((sock,label))
report()
for x in listeners:
 th=threading.Thread(target=listen,args=x,daemon=True);th.start()
while read_control()!='STOP':time.sleep(.1)
for th in threads:th.join(timeout=2)
