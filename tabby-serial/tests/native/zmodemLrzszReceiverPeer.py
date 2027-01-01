"""Original bounded transparent relay for independent GNU rz over owned PTYs.
Faults alter only the test transport, never the product or a physical port."""
import binascii,hashlib,json,os,pathlib,pty,re,select,subprocess,sys,time,tty
root=pathlib.Path(sys.argv[1]);mode=sys.argv[2];size=int(sys.argv[3]);dest=root/'source.bin'
modes={'normal','crc16','corrupt-three','corrupt-multiple','drop-ack','duplicate-ack','drop-last-ack','drop-eof-response','drop-fin-response','protect','cancel-held'}
assert root.is_dir() and mode in modes and 1<=size<=263111
assert (list(root.iterdir())==[dest] and dest.read_bytes()==b'PRESERVE') if mode=='protect' else not list(root.iterdir())
app_m,app_s=pty.openpty();tty.setraw(app_s);print(os.ttyname(app_s),flush=True);assert sys.stdin.readline().strip()=='go'
peer_m,peer_s=pty.openpty();tty.setraw(peer_s)
appbuf=bytearray();peerbuf=bytearray();faults=[];positions=[];responses=[];tx_bytes=rx_bytes=peer_bytes=0;sent_eof=False;held=False;peer=None
def write_all(fd,b):
 while b:
  assert select.select([],[fd],[],3)[1], 'owned relay write timeout'
  n=os.write(fd,b);b=b[n:]
def unescape_unit(buf,i):
 if i>=len(buf):return None
 c=buf[i];i+=1
 if c!=24:return c,i
 if i>=len(buf):return None
 e=buf[i];i+=1
 return (127 if e==108 else 255 if e==109 else e^64),i
def unescape_fixed(buf,i,count):
 out=[]
 for _ in range(count):
  r=unescape_unit(buf,i)
  if r is None:return None
  c,i=r;out.append(c)
 return bytes(out),i
def encode(data):
 out=bytearray()
 for c in data:
  if c in (127,255):out.extend((24,108 if c==127 else 109))
  elif c&0x60==0:out.extend((24,c^64))
  else:out.append(c)
 return out
def headerhex(t,p):
 b=bytes([t])+p.to_bytes(4,'little');return b'**\x18B'+(b+binascii.crc_hqx(b,0).to_bytes(2,'big')).hex().encode()+b'\r\x8a'
def parsehex(b):
 if len(b)<20:return None
 assert b[:4]==b'**\x18B' and bytes(x&127 for x in b[18:20])==b'\r\n'
 h=bytes.fromhex(bytes(x&127 for x in b[4:18]).decode());assert binascii.crc_hqx(h[:5],0)==int.from_bytes(h[5:],'big')
 return h[0],int.from_bytes(h[1:5],'little')
def parsebinary(b):
 if len(b)<3:return None
 width=4 if b[2]==67 else 2
 r=unescape_fixed(b,3,5+width)
 if r is None:return None
 h,i=r;typ=h[0];pos=int.from_bytes(h[1:5],'little')
 check=(binascii.crc32(h[:5])&0xffffffff).to_bytes(4,'little') if width==4 else binascii.crc_hqx(h[:5],0).to_bytes(2,'big')
 assert h[5:]==check and typ in (4,10)
 data=bytearray()
 while True:
  if i>=len(b):return None
  if b[i]==24 and i+1<len(b) and b[i+1]==107:break
  r=unescape_unit(b,i)
  if r is None:return None
  c,i=r;data.append(c);assert len(data)<=1024
 start=i+2;r=unescape_fixed(b,start,width)
 if r is None:return None
 check,end=r;raw=bytes(data)+b'k'
 good=(binascii.crc32(raw)&0xffffffff).to_bytes(4,'little') if width==4 else binascii.crc_hqx(raw,0).to_bytes(2,'big')
 assert check==good,'actual sender wire CRC was not correct before relay fault'
 return typ,pos,width,start,end,check
def relay_app(b):
 global sent_eof
 appbuf.extend(b);assert len(appbuf)<=8192
 while appbuf:
  if appbuf[0] in (17,19):
   write_all(peer_m,bytes(appbuf[:1]));del appbuf[:1];continue
  if appbuf[:1]==b'O':
   if len(appbuf)<2:break
   assert appbuf[:2]==b'OO';write_all(peer_m,b'OO');del appbuf[:2];continue
  if len(appbuf)<4:break
  if appbuf[:4]==b'**\x18B':
   h=parsehex(appbuf)
   if h is None:break
   typ,pos=h;assert typ in (8,11),'No remote command or proactive invite permitted'
   if typ==11:sent_eof=True
   write_all(peer_m,bytes(appbuf[:20]));del appbuf[:20];continue
  assert appbuf[:2]==b'*\x18' and appbuf[2] in (65,67),repr(appbuf[:8])
  r=parsebinary(appbuf)
  if r is None:break
  typ,pos,width,start,end,check=r;raw=bytes(appbuf[:end]);del appbuf[:end]
  if typ==10:
   positions.append([pos,width*8]);assert len(positions)<=300
   fault=(mode=='corrupt-three' and pos==1024 and len(faults)<3) or (mode=='corrupt-multiple' and pos in (1024,2048,3072) and pos not in faults)
   if fault:raw=raw[:start]+encode(bytes([check[0]^1])+check[1:])+raw[end:];faults.append(pos)
  write_all(peer_m,raw)
def relay_peer(b):
 global rx_bytes,held
 if held:return
 peerbuf.extend(b);assert len(peerbuf)<=8192
 while peerbuf:
  if peerbuf[0] in (17,19):
   if not held:write_all(app_m,bytes(peerbuf[:1]));rx_bytes+=1
   del peerbuf[:1];continue
  if len(peerbuf)<4:break
  # Remote five CAN sequence after refused operation is not interpreted as a header.
  if peerbuf[0]==24:
   data=bytes(peerbuf);peerbuf.clear();write_all(app_m,data);rx_bytes+=len(data);continue
  h=parsehex(peerbuf)
  if h is None:break
  typ,pos=h;responses.append([typ,pos]);assert len(responses)<=400
  raw=bytes(peerbuf[:20]);del peerbuf[:20]
  if mode in ('crc16','corrupt-multiple') and typ==1:
   raw=headerhex(1,pos&~0x20000000)  # force conservative CRC16 capability in relay; peer still GNU rz
  selected=(mode in ('drop-ack','duplicate-ack','cancel-held') and typ==3 and pos==1024) or (mode=='drop-last-ack' and typ==3 and pos==size) or (mode=='drop-eof-response' and typ==1 and sent_eof) or (mode=='drop-fin-response' and typ==8)
  if selected and not faults:
   faults.append(pos)
   if mode=='duplicate-ack':raw=raw+raw
   else:
    if mode=='cancel-held':held=True;print(json.dumps({'held':True,'position':pos,'forwardedRxBytes':rx_bytes}),flush=True)
    raw=b''
  if not held:write_all(app_m,raw);rx_bytes+=len(raw)
try:
 peer=subprocess.Popen([os.environ['LRZSZ_RZ'],'-Z','-b','-R','-p','-q','-t','20'],cwd=root,stdin=peer_s,stdout=peer_s,stderr=subprocess.PIPE,close_fds=True)
 deadline=time.monotonic()+45;stopped=False
 while time.monotonic()<deadline:
  if peer.poll() is not None and mode not in ('drop-fin-response','protect','cancel-held'):break
  ready,_,_=select.select([app_m,peer_m,sys.stdin.fileno()],[],[],.1)
  if sys.stdin.fileno() in ready:
   assert sys.stdin.readline().strip()=='stop';stopped=True;break
  if app_m in ready:
   data=os.read(app_m,4096);tx_bytes+=len(data);relay_app(data)
  if peer_m in ready and peer.poll() is None:
   data=os.read(peer_m,4096);peer_bytes+=len(data);relay_peer(data)
 else:raise TimeoutError('owned ZMODEM receiver deadline')
 expected_failure=mode in ('drop-fin-response','protect','cancel-held')
 if not expected_failure:
  assert peer.wait(timeout=2)==0
 else:
  assert stopped
 data=dest.read_bytes() if dest.exists() else b''
 evidence={'ok':not expected_failure and peer.returncode==0,'mode':mode,'faults':faults,'positions':positions,'responses':responses,'txBytes':tx_bytes,'rxBytes':rx_bytes,'peerBytes':peer_bytes,'destinationBytes':len(data),'destinationSHA256':hashlib.sha256(data).hexdigest(),'held':held,'peerExit':peer.returncode}
 print(json.dumps(evidence),flush=True);time.sleep(.2)
finally:
 if peer and peer.poll() is None:peer.kill();peer.wait()
 for fd in (app_m,app_s,peer_m,peer_s):os.close(fd)
