"""Independent Debian lrzsz rb, owned PTY and empty disposable output only."""
import os,pty,tty,sys,time,json,pathlib,subprocess
root=pathlib.Path(sys.argv[1]);assert root.is_dir() and not list(root.iterdir())
m,s=pty.openpty();tty.setraw(s);print(os.ttyname(s),flush=True);assert sys.stdin.readline().strip()=='go'
peer=None
try:
 rb=os.environ['LRZSZ_RB']
 peer=subprocess.Popen([rb,'--binary','--protect','--restricted','--quiet','--timeout','30'],stdin=m,stdout=m,stderr=subprocess.PIPE,cwd=root,env={**os.environ,'TERM':'dumb'})
 stderr=peer.communicate(timeout=15)[1];print(json.dumps({'ok':peer.returncode==0,'files':[x.name for x in root.iterdir()],'stderr':stderr.decode(errors='replace')[-200:]}),flush=True);assert peer.returncode==0;time.sleep(.5)
finally:
 if peer and peer.poll() is None:peer.kill();peer.wait()
 os.close(m);os.close(s)
