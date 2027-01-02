"""Paramiko 3.5.1 peer contract; never a product/GUI acceptance result."""
import concurrent.futures, json, os, pathlib, subprocess, sys, tempfile, time
import paramiko

with tempfile.TemporaryDirectory(prefix='sftp-completion-host-') as d:
 root=pathlib.Path(d);remote=root/'sftp-peer-root';remote.mkdir();gates=root/'sftp-completion-gates';gates.mkdir();state=root/'peer.json'
 (remote/'zero-remote.bin').write_bytes(b'')
 (remote/'remote-collision.bin').write_bytes(b'preserve')
 (remote/"remote file's name.txt").write_bytes(b'COPY_ONLY_FIXTURE')
 env={**os.environ,'SMOKE_USER':'completion-user','SMOKE_PASSWORD':'completion-pass'}
 peer=subprocess.Popen([sys.executable,str(pathlib.Path(__file__).with_name('sftp-completion-fixture.py')),'--sftp-root',str(remote),'--completion-gates',str(gates),'--state',str(state),'--nonce','synthetic'],env=env)
 t=None
 def wait_event(event):
  end=time.monotonic()+10
  while time.monotonic()<end:
   if peer.poll() is not None:raise RuntimeError('peer exited')
   if state.exists():
    try:
     if event in json.loads(state.read_text())['events']:return
    except (OSError,ValueError):pass
   time.sleep(.025)
  raise AssertionError('missing event:'+event)
 def release(name,operation):
  (gates/('release-'+name+'-'+operation)).touch(exist_ok=False)
 try:
  for _ in range(100):
   if peer.poll() is not None:raise RuntimeError('peer exited')
   if state.exists():break
   time.sleep(.05)
  port=json.loads(state.read_text())['port'];t=paramiko.Transport(('127.0.0.1',port));t.connect(username=env['SMOKE_USER'],password=env['SMOKE_PASSWORD'])
  data=bytes((n*17+31)&255 for n in range(4096))
  with paramiko.SFTPClient.from_transport(t) as s, concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
   f=s.open('/zero-upload.bin','wx')
   pending=pool.submit(f.close)
   wait_event('sftp-completion-gate:zero-upload.bin:close')
   assert not pending.done() and (remote/'zero-upload.bin').read_bytes()==b''
   release('zero-upload.bin','close');pending.result(timeout=10)
   wait_event('sftp-completion-closed:zero-upload.bin')

   f=s.open('/zero-remote.bin','rb');assert f.read()==b''
   pending=pool.submit(f.close)
   wait_event('sftp-completion-gate:zero-remote.bin:close')
   assert not pending.done()
   release('zero-remote.bin','close');pending.result(timeout=10)
   wait_event('sftp-completion-closed:zero-remote.bin')

   f=s.open('/blocked-upload.bin','wx')
   pending=pool.submit(f.write,data)
   wait_event('sftp-completion-gate:blocked-upload.bin:write')
   assert not pending.done() and (remote/'blocked-upload.bin').read_bytes()==b''
   release('blocked-upload.bin','write');pending.result(timeout=10)
   f.close()
   assert (remote/'blocked-upload.bin').read_bytes()==data
   wait_event('sftp-completion-closed:blocked-upload.bin')

   f=s.open('/partial-upload.bin','wx')
   try:
    f.write(data)
   except OSError:pass
   else:raise AssertionError('injected write failure not propagated')
   finally:f.close()
   wait_event('sftp-completion-injected-write-failure:partial-upload.bin')
   assert (remote/'partial-upload.bin').read_bytes()==data[:32]
   for name in ('/partial-upload.bin','/remote-collision.bin','/../outside.bin','/zero-remote.bin'):
    try:
     with s.open(name,'wx') as f:f.write(b'forbidden')
    except OSError:pass
    else:raise AssertionError('fixture failed to refuse existing/escape/protected path')
   assert (remote/'partial-upload.bin').read_bytes()==data[:32]
   assert (remote/'remote-collision.bin').read_bytes()==b'preserve'
   # New path-copy fixture is an ordinary read-only synthetic filename; prove
   # metadata counter records list/stat/canonical operations independently.
   before=json.loads(state.read_text())['copyMetrics']
   assert "remote file's name.txt" in s.listdir('/')
   assert s.stat("/remote file's name.txt").st_size==17
   with s.open("/remote file's name.txt",'rb') as f:assert f.read()==b'COPY_ONLY_FIXTURE'
   try:
    with s.open("/remote file's name.txt",'wb') as f:f.write(b'forbidden')
   except OSError:pass
   else:raise AssertionError('clipboard-only fixture incorrectly writable')
   after=json.loads(state.read_text())['copyMetrics']
   assert after['metadata']>=before['metadata']+2 and after['postEchoShellBytes']==before['postEchoShellBytes']==0
   assert (remote/"remote file's name.txt").read_bytes()==b'COPY_ONLY_FIXTURE'

  print('SFTP_COMPLETION_FIXTURE_PASS zero upload/download close gates, pending last write, injected partial, no clobber/escape')
 finally:
  if t:t.close()
  peer.terminate();peer.wait(timeout=15)
