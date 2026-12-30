"""Separate smoke of disposable SFTP test peer, not product acceptance."""
import hashlib,json,os,pathlib,subprocess,sys,tempfile,time
import paramiko
with tempfile.TemporaryDirectory(prefix='sftp-host-fixture-') as d:
 root=pathlib.Path(d);remote=root/'sftp-peer-root';remote.mkdir();state=root/'peer.json'
 (remote/'remote-source.bin').write_bytes(b'fixture-only download\x00\xff')
 (remote/'remote-collision.bin').write_bytes(b'preserve')
 for name in ('nav-a','nav-b','nav-slow'):
  (remote/name).mkdir();(remote/name/(name+'-marker.txt')).write_bytes(b'fixture only')
 env={**os.environ,'SMOKE_USER':'fixture-user','SMOKE_PASSWORD':'fixture-pass'}
 peer=subprocess.Popen([sys.executable,str(pathlib.Path(__file__).with_name('sftp_fixture.py')),'--sftp-root',str(remote),'--state',str(state),'--nonce','synthetic'],env=env)
 t=None
 try:
  for _ in range(100):
   if peer.poll()!=None:raise RuntimeError('peer exited')
   if state.exists():break
   time.sleep(.05)
  port=json.loads(state.read_text())['port'];t=paramiko.Transport(('127.0.0.1',port));t.connect(username=env['SMOKE_USER'],password=env['SMOKE_PASSWORD'])
  with paramiko.SFTPClient.from_transport(t) as s:
   assert {'remote-source.bin','nav-a','nav-b','nav-slow'}<=set(s.listdir('/'))
   assert s.listdir('/nav-a')==['nav-a-marker.txt']
   assert s.listdir('/nav-b')==['nav-b-marker.txt']
   try:s.listdir('/nav-denied')
   except OSError:pass
   else:raise AssertionError('fixture admitted denied directory')
   events=json.loads(state.read_text())['events'];assert [e for e in events if e.startswith('nav-')]==['nav-list:/','nav-list:/nav-a','nav-list:/nav-b','nav-denied:/nav-denied']
   (root/'nav-release').write_text('release isolated listing');assert s.listdir('/nav-slow')==['nav-slow-marker.txt']
   assert [e for e in json.loads(state.read_text())['events'] if e.startswith('nav-')][-2:]==['nav-pending:/nav-slow','nav-list:/nav-slow']
   with s.open('/remote-source.bin','rb') as f:assert f.read()==(remote/'remote-source.bin').read_bytes()
   with s.open('/upload-copy.bin','wx') as f:f.write(b'fixture-only upload\x00\xff')
   assert (remote/'upload-copy.bin').read_bytes()==b'fixture-only upload\x00\xff'
   for name in ('/remote-collision.bin','/../outside.bin'):
    try:
     with s.open(name,'wx') as f:f.write(b'forbidden')
    except OSError:pass
    else:raise AssertionError('fixture failed to refuse existing/escape path')
   assert (remote/'remote-collision.bin').read_bytes()==b'preserve'
  with t.open_session() as channel:
   channel.get_pty();channel.invoke_shell();channel.settimeout(5)
   received=b''
   while b'SYNTHETIC-SSH-READY' not in received:received+=channel.recv(1024)
   channel.sendall(b'synthetic')
   received=b''
   while b'ECHO:synthetic' not in received:received+=channel.recv(1024)
   channel.sendall(b'\r\x1b[15~')
   for _ in range(100):
    record=json.loads(state.read_text())
    shell_rx=''.join(e.split(':',1)[1] for e in record['events'] if e.startswith('shell-rx:'))
    if len(shell_rx)>=12:break
    time.sleep(.05)
   assert shell_rx=='0d1b5b31357e'
  print('SFTP_FIXTURE_PASS read, exclusive write, no clobber, no traversal')
 finally:
  if t:t.close()
  peer.terminate();peer.wait(timeout=15)
