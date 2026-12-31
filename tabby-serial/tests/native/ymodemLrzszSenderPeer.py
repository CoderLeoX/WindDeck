"""Independent GNU sb peer over two owned native PTYs. No real serial device."""
import hashlib,json,os,pathlib,pty,select,subprocess,sys,time,tty
root=pathlib.Path(sys.argv[1]);mode=sys.argv[2];source=root/'remote.bin'
assert root.is_dir() and source.is_file() and mode in ('normal','corrupt-data-once','drop-data-ack','drop-metadata-ack-c')
app_m,app_s=pty.openpty();tty.setraw(app_s)
print(os.ttyname(app_s),flush=True);assert sys.stdin.readline().strip()=='go'
peer_m,peer_s=pty.openpty();tty.setraw(peer_s)
peer=None;faulted=False;acks=0;skip_c=False;pending=bytearray();controls=bytearray();peer_bytes=0;forwarded_bytes=0
def transform(data,direction):
    global faulted,acks,skip_c
    if direction=='app' and mode in ('drop-data-ack','drop-metadata-ack-c') and not faulted:
        out=bytearray()
        for b in data:
            if skip_c:
                assert b==0x43
                skip_c=False;faulted=True;continue
            if b==6:
                acks+=1
                if mode=='drop-metadata-ack-c' and acks==1:skip_c=True;continue
                if mode=='drop-data-ack' and acks==2:faulted=True;continue
            out.append(b)
        return bytes(out)
    if direction=='peer' and mode=='corrupt-data-once' and not faulted:
        pending.extend(data);out=bytearray()
        while pending:
            b=pending[0]
            if b not in (1,2):
                out.append(b);del pending[0];continue
            size=(128 if b==1 else 1024)+5
            if len(pending)<size:break
            frame=pending[:size];del pending[:size]
            if frame[1]==1:
                frame[7]^=0x80;faulted=True;out.extend(frame);out.extend(pending);pending.clear();break
            out.extend(frame)
        return bytes(out)
    return data
def write_all(fd,buf):
    while buf:buf=buf[os.write(fd,buf):]
try:
    peer=subprocess.Popen([os.environ['LRZSZ_SB'],'-k','-b','-q',source.name],cwd=root,stdin=peer_s,stdout=peer_s,stderr=subprocess.PIPE,close_fds=True)
    deadline=time.monotonic()+30
    while time.monotonic()<deadline:
        ready,_,_=select.select([app_m,peer_m],[],[],.1)
        if app_m in ready:
            data=os.read(app_m,4096);controls.extend(data);write_all(peer_m,transform(data,'app'))
        if peer_m in ready:
            data=os.read(peer_m,4096);peer_bytes+=len(data);out=transform(data,'peer');forwarded_bytes+=len(out);write_all(app_m,out)
        if peer.poll() is not None:break
    else:raise TimeoutError('owned YMODEM sender deadline')
    peer.wait(timeout=2);assert mode=='normal' or faulted
    print(json.dumps({'ok':peer.returncode==0,'fault':mode,'faultInjected':faulted,'peerBytes':peer_bytes,'forwardedBytes':forwarded_bytes,'controls':controls.hex(),'sourceSHA256':hashlib.sha256(source.read_bytes()).hexdigest(),'stderr':peer.stderr.read().decode(errors='replace')[-200:]}),flush=True)
    assert peer.returncode==0;time.sleep(.2)
finally:
    if peer and peer.poll() is None:peer.kill();peer.wait()
    for fd in (app_m,app_s,peer_m,peer_s):os.close(fd)
