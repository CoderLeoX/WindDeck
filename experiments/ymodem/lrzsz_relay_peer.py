"""Owned native PTY + GNU rb independent byte streams (no PTY flush on rb stdout)."""
import os,pty,tty,sys,time,json,pathlib,subprocess,select
root=pathlib.Path(sys.argv[1]);assert root.is_dir() and not list(root.iterdir())
m,s=pty.openpty();tty.setraw(s);print(os.ttyname(s),flush=True);assert sys.stdin.readline().strip()=='go'
rb=os.environ['LRZSZ_RB'];peer=None
try:
 peer=subprocess.Popen([rb,'--binary','--protect','--restricted','--quiet','--timeout','30'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,cwd=root,env={**os.environ,'TERM':'dumb'},bufsize=0)
 deadline=time.monotonic()+15; in_count=out_count=0;last_out=b'';stream=peer.stdout.fileno()
 while time.monotonic()<deadline:
  rr,_,_=select.select([m,stream],[],[],.1)
  if m in rr:
   tx=os.read(m,4096)
   if tx:
    try:peer.stdin.write(tx);in_count+=len(tx)
    except BrokenPipeError:pass
  if stream in rr:
   rx=os.read(stream,4096)
   if not rx:break
   out_count+=len(rx);last_out=(last_out+rx)[-12:];pos=0
   while pos<len(rx):pos+=os.write(m,rx[pos:])
 else:raise TimeoutError('owned peer deadline')
 peer.wait(timeout=2);stderr=peer.stderr.read()
 print(json.dumps({'ok':peer.returncode==0,'files':[x.name for x in root.iterdir()],'rbEmittedBytes':out_count,'lastRbBytes':last_out.hex(),'forwardedTxBytes':in_count,'stderr':stderr.decode(errors='replace')[-200:]}),flush=True);assert peer.returncode==0;time.sleep(.5)
finally:
 if peer and peer.poll() is None:peer.kill();peer.wait()
 os.close(m);os.close(s)
