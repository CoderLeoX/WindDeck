"""Windows fixture: two loopback synthetic SSH peers, byte capture only; never runs shell commands."""
import argparse, base64, hashlib, json, os, pathlib, socket, threading, time
import paramiko
p=argparse.ArgumentParser();p.add_argument('--state',required=True);p.add_argument('--control',required=True);p.add_argument('--nonce',required=True);args=p.parse_args()
state=pathlib.Path(args.state);control=pathlib.Path(args.control)
user=os.environ['SMOKE_USER'];password=os.environ['SMOKE_PASSWORD']
key=paramiko.ECDSAKey.generate();lock=threading.RLock();sessions={};ports={}
def report():
 with lock:
  tmp=state.with_suffix('.tmp')
  data={'keyType':key.get_name(),'digest':base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode(),'ports':ports,'sessions':{k:{'events':v['events'],'tx':base64.b64encode(v['tx']).decode(),'closed':v['closed']} for k,v in sessions.items()}}
  tmp.write_text(json.dumps(data))
  for attempt in range(50):
   try:os.replace(tmp,state);break
   except PermissionError:
    if attempt==49:raise
    time.sleep(.02)
def add(s,event):
 with lock:sessions[s]['events'].append(event);report()
class Server(paramiko.ServerInterface):
 def __init__(self,s):self.s=s;self.shell=threading.Event()
 def get_allowed_auths(self,username):return 'password'
 def check_auth_password(self,username,attempt):
  if username==user and attempt==password:add(self.s,'password-auth');return paramiko.AUTH_SUCCESSFUL
  add(self.s,'rejected-auth');return paramiko.AUTH_FAILED
 def check_channel_request(self,kind,chanid):
  if kind=='session':add(self.s,'session-channel');return paramiko.OPEN_SUCCEEDED
  return paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED
 def check_channel_pty_request(self,*_args):add(self.s,'pty');return True
 def check_channel_shell_request(self,channel):add(self.s,'shell');self.shell.set();return True
def serve(sock,s):
 transport=None
 try:
  conn,_=sock.accept();transport=paramiko.Transport(conn);transport.add_server_key(key)
  server=Server(s);transport.start_server(server=server);channel=transport.accept(30)
  if channel is None or not server.shell.wait(30):raise RuntimeError('missing shell')
  channel.settimeout(.1);channel.sendall(('SYNTHETIC-SSH-READY-'+s+'\r\n').encode()+b'\x1b[?2004h');add(s,'ready-sent')
  while transport.is_active():
   if control.exists() and control.read_text().strip()==s:break
   try:data=channel.recv(65536)
   except socket.timeout:continue
   if not data:break
   with lock:
    sessions[s]['tx']+=data
    if len(sessions[s]['tx'])>65536:raise RuntimeError('Unexpected fixture TX size')
    report()
 except Exception as e:
  add(s,'peer-error:'+type(e).__name__)
 finally:
  if transport:transport.close()
  with lock:sessions[s]['closed']=True;report()
  sock.close()
listeners=[]
for s in ('A','B','C'):
 sock=socket.socket();sock.bind(('127.0.0.1',0));sock.listen(1);sock.settimeout(240)
 ports[s]=sock.getsockname()[1];sessions[s]={'events':[],'tx':b'','closed':False};listeners.append((sock,s))
report()
threads=[threading.Thread(target=serve,args=x,daemon=True) for x in listeners]
for t in threads:t.start()
for t in threads:t.join()
