import base64,hashlib,json,os,pathlib,subprocess,sys,tempfile,time,unittest
import paramiko
class SmokeFixture(unittest.TestCase):
 def test_pinned_ephemeral_key_auth_pty_echo(self):
  with tempfile.TemporaryDirectory() as d:
   state=pathlib.Path(d)/'state.json';nonce='SMOKE_SYNTHETIC'
   child=subprocess.Popen([sys.executable,str(pathlib.Path(__file__).with_name('ssh_fixture.py')),'--state',str(state),'--nonce',nonce],env={**os.environ,'SMOKE_USER':'fixture-user','SMOKE_PASSWORD':'fixture-only'})
   try:
    for _ in range(150):
     if state.exists():break
     time.sleep(.03)
    metadata=json.loads(state.read_text())
    t=paramiko.Transport(('127.0.0.1',metadata['port']))
    t.start_client();k=t.get_remote_server_key()
    self.assertEqual(k.get_name(),metadata['keyType'])
    self.assertEqual(base64.b64encode(hashlib.sha256(k.asbytes()).digest()).decode(),metadata['digest'])
    t.auth_password('fixture-user','fixture-only')
    ch=t.open_session();ch.get_pty();ch.invoke_shell()
    self.assertIn(b'SYNTHETIC-SSH-READY',ch.recv(4096))
    ch.sendall(nonce.encode());self.assertIn(('ECHO:'+nonce).encode(),ch.recv(4096))
    # The received echo precedes the peer's atomic evidence publication.
    expected=['password-auth','session-channel','pty','shell','ready-sent','nonce-received','echo-sent']
    deadline=time.monotonic()+3
    observed=[]
    while time.monotonic()<deadline:
     time.sleep(.02)
     self.assertIsNone(child.poll(),'SSH fixture exited before publishing complete evidence')
     try:
      observed=json.loads(state.read_text())['events']
     except (FileNotFoundError,PermissionError,json.JSONDecodeError):
      continue
     self.assertEqual(observed,expected[:len(observed)],'Unexpected SSH event sequence')
     if observed==expected:break
    self.assertEqual(observed,expected,'Peer did not publish complete echo evidence')
    t.close()
   finally:child.terminate();child.wait()
if __name__=='__main__':unittest.main(verbosity=2)
