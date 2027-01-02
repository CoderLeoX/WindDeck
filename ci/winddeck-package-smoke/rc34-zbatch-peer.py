"""Independent CRC16/CRC32 ordered multi-file ZMODEM wire ledger."""
import binascii,hashlib,json,struct,zlib
FILES=[('first.bin',bytes((i*67+11)&255 for i in range(1024))+b'\x1a'),('second.bin',bytes(range(17))),('third.bin',b'\x18\xff')]
def digest(data):return hashlib.sha256(data).hexdigest()
def fcs(data,w):return struct.pack('>H',binascii.crc_hqx(data,0)) if w==16 else struct.pack('<I',zlib.crc32(data))
def body(t,val):return struct.pack('<BI',t,val)
def esc(data):
 out=bytearray()
 for x in data:
  if x in (127,255):out.extend((24,108 if x==127 else 109))
  elif x&0x60==0:out.extend((24,x^0x40))
  else:out.append(x)
 return bytes(out)
def binary(t,val,w,data):
 h=body(t,val);return bytes((42,24,65 if w==16 else 67))+esc(h+fcs(h,w))+esc(data)+b'\x18k'+esc(fcs(data+b'k',w))+b'\x11'
def hexh(t,val=0):
 h=body(t,val);return b'**\x18B'+(h+fcs(h,16)).hex().encode()+b'\r\n'+(b'' if t in (3,8) else b'\x11')
def plan(w,mode='success'):
 init=hexh(1,0x20000400 if w==32 else 0x00000400)
 def step(kind,out,rx=b'',index=None,offset=None):return dict(kind=kind,out=list(out),rx=list(rx),index=index,offset=offset)
 steps=[]
 for idx,(name,data) in enumerate(FILES):
  meta=binary(4,0x01070000,w,f'{name}\0{len(data)} 0 0 0\0'.encode())
  steps.append(step('metadata',meta,hexh(5) if idx==1 and mode=='skip' else hexh(9),idx))
  if mode=='skip' and idx==1:return dict(init=list(init),steps=steps,width=w,complete=False)
  for off in range(0,len(data),1024):
   frame=data[off:off+1024];steps.append(step('data',binary(10,off,w,frame),hexh(3,off+len(frame)),idx,off))
  steps.append(step('eof',hexh(11,len(data)),b'' if mode=='cancel' else init,idx))
  if mode=='cancel':return dict(init=list(init),steps=steps,width=w,complete=False)
 steps.extend((step('fin',hexh(8),hexh(8)),step('oo',b'OO')))
 return dict(init=list(init),steps=steps,width=w,complete=True)
manifest=[[n,len(b),digest(b)] for n,b in FILES];canonical=json.dumps(manifest,separators=(',',':'))
print(json.dumps(dict(files=[dict(name=n,data=list(b),sha256=digest(b)) for n,b in FILES],manifest=canonical,batchSha256=digest(canonical.encode()),plans={'crc16':plan(16),'crc32':plan(32),'skip':plan(32,'skip'),'cancel':plan(32,'cancel'),'blur':plan(32,'cancel'),'ctrlc':plan(32,'cancel')}),separators=(',',':')))
