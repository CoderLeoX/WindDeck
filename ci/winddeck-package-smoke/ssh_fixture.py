"""Loopback-only synthetic SSH echo peer. No subprocess / real shell / command execution."""
import argparse, base64, hashlib, json, os, pathlib, socket, threading, time
import paramiko
p=argparse.ArgumentParser();p.add_argument('--state',required=True);p.add_argument('--nonce',required=True);args=p.parse_args()
state=pathlib.Path(args.state); user=os.environ['SMOKE_USER']; password=os.environ['SMOKE_PASSWORD']
events=[]; lock=threading.Lock(); port=0
key=paramiko.ECDSAKey.generate()
def report():
 with lock:
  tmp=state.with_suffix('.tmp');tmp.write_text(json.dumps({'port':port,'keyType':key.get_name(),'digest':base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode(),'events':events}))
  # Windows readers may briefly deny replacing an open state file. Preserve
  # atomic publication, and bound retries instead of killing the SSH peer.
  for attempt in range(50):
   try:os.replace(tmp,state);break
   except PermissionError:
    if attempt == 49:raise
    time.sleep(.02)
def add(event):
 events.append(event);report()
class Server(paramiko.ServerInterface):
 def __init__(self):self.shell=threading.Event()
 def get_allowed_auths(self,username):return 'password'
 def check_auth_password(self,username,attempt):
  if username==user and attempt==password:add('password-auth');return paramiko.AUTH_SUCCESSFUL
  add('rejected-auth');return paramiko.AUTH_FAILED
 def check_channel_request(self,kind,chanid):
  if kind=='session':add('session-channel');return paramiko.OPEN_SUCCEEDED
  return paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED
 def check_channel_pty_request(self,*_args):add('pty');return True
 def check_channel_shell_request(self,channel):add('shell');self.shell.set();return True
with socket.socket() as listener:
 listener.bind(('127.0.0.1',0));listener.listen(1);listener.settimeout(60);port=listener.getsockname()[1];report()
 conn,_=listener.accept()
 transport=paramiko.Transport(conn)
 try:
  transport.add_server_key(key);server=Server();transport.start_server(server=server)
  channel=transport.accept(30)
  if channel is None or not server.shell.wait(30):raise RuntimeError('no shell requested')
  channel.settimeout(20);channel.sendall(b'SYNTHETIC-SSH-READY\r\n');add('ready-sent')
  buf=b''
  while len(buf)<4096:
   data=channel.recv(1024)
   if not data:break
   buf+=data
   if args.nonce.encode() in buf:
    add('nonce-received');channel.sendall(('ECHO:'+args.nonce+'\r\n').encode());add('echo-sent');break
  # Keep the terminal live long enough to confirm renderer state.
  time.sleep(10)
 finally:transport.close()
