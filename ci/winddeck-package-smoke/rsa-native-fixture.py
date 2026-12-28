"""SSH localhost-only synthetic RSA2048; no existing keys, no real users or shell."""
import argparse,pathlib,tempfile,subprocess,threading,socket,time,json,base64,hashlib,paramiko
from paramiko.auth_handler import AuthHandler
parser=argparse.ArgumentParser();parser.add_argument("--no-server-sig-algs",action="store_true");args=parser.parse_args()
orig=AuthHandler._generate_key_from_request
def observe(self,algorithm,blob):
 self.transport.synthetic_algorithms.append(algorithm)
 return orig(self,algorithm,blob)
AuthHandler._generate_key_from_request=observe
script=pathlib.Path(__file__).with_name('rsa-native-client.cjs')
host=paramiko.ECDSAKey.generate();fp=base64.b64encode(hashlib.sha256(host.asbytes()).digest()).decode().rstrip('=')
class Server(paramiko.ServerInterface):
 def get_allowed_auths(self,username):return 'publickey'
 def check_auth_none(self,username):return paramiko.AUTH_FAILED
 def check_auth_publickey(self,username,key):return paramiko.AUTH_SUCCESSFUL if username=='synthetic-rsa' and key==good else paramiko.AUTH_FAILED
with tempfile.TemporaryDirectory(prefix='winddeck-rsa-auth-') as d:
 d=pathlib.Path(d)
 for file in ('good','wrong'):
  subprocess.run(['ssh-keygen','-q','-t','rsa','-b','2048','-N','','-f',str(d/file)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 good=paramiko.RSAKey.from_private_key_file(str(d/'good'))
 report=[]
 cases=[('rsa-sha2-256','null','good'),('rsa-sha2-256','sha256','good'),('rsa-sha2-256','sha512','good'),('rsa-sha2-256','sha1','good'),('rsa-sha2-256','sha256','wrong'),('rsa-sha2-512','null','good'),('rsa-sha2-512','sha512','good'),('rsa-sha2-512','sha256','good'),('rsa-sha2-512','sha1','good'),('rsa-sha2-512','sha512','wrong')]
 for allowed,hash,key in cases:
  with socket.socket() as listener:
   listener.bind(('127.0.0.1',0));listener.listen(1);listener.settimeout(10)
   port=listener.getsockname()[1]; observed=[]; errors=[]
   def server():
    t=None
    try:
     conn,_=listener.accept()
     disabled=[a for a in paramiko.Transport._preferred_pubkeys if a!=allowed]
     t=paramiko.Transport(conn,disabled_algorithms={'pubkeys':disabled},server_sig_algs=not args.no_server_sig_algs)
     t.synthetic_algorithms=observed
     assert tuple(t.preferred_pubkeys)==(allowed,),t.preferred_pubkeys
     t.add_server_key(host);t.start_server(server=Server())
     deadline=time.monotonic()+8
     while t.is_active() and time.monotonic()<deadline:time.sleep(.025)
    except Exception as e:errors.append(type(e).__name__)
    finally:
     if t:t.close()
   worker=threading.Thread(target=server,daemon=True);worker.start()
   client=subprocess.run(['node',str(script),str(port),str(d/key),hash,fp],capture_output=True,text=True,timeout=15)
   worker.join(10)
   assert client.returncode==0,client.stderr
   row=json.loads(client.stdout.splitlines()[-1]);row.update({'allowed':allowed,'identity':key,'serverAlgorithms':observed,'serverErrors':errors})
   expect=key=='good' and (allowed=='rsa-sha2-'+hash.removeprefix('sha') or hash=='null' and not args.no_server_sig_algs)
   assert row['auth']==expect,row
   if hash=='null':
    assert observed and all(a==(allowed if not args.no_server_sig_algs else 'ssh-rsa') for a in observed),row
   report.append(row)
 print(json.dumps({'russh':'0.1.38','paramiko':paramiko.__version__,'advertisedServerSigAlgs':not args.no_server_sig_algs,'cases':report},indent=2))
