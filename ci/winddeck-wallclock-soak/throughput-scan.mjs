// Audit-only scanner. No application code, timestamp injection, or writes.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
export const FRAME_BYTES=512
export const CAP_BYTES=1048576
const sha=b=>createHash('sha256').update(b).digest('hex')
export function frame(id,n,nonce){
 assert.match(id,/^[ABC][1-9]$/);assert.ok(Number.isInteger(n)&&n>=1&&n<1e6);assert.match(nonce,/^SMOKE_[a-f0-9]{16}$/)
 const h='WD_SOAK_'+id+'_'+String(n).padStart(6,'0')+'_'+nonce+'_'
 return Buffer.from(h+'.'.repeat(FRAME_BYTES-h.length-2)+'\r\n','ascii')
}
const nameRE=/^(WD-SOAK-([ABC])-.+?)-(\d{4})(?:-text-(\d{4}))?\.(raw|log)$/
const frameRE=/^WD_SOAK_([ABC][1-9])_(\d{6})_/
const tsRE=/^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} [+-]\d{2}:\d{2}\] /
function entries(names){
 const items=names.filter(n=>/\.raw$|\.log$/.test(n)).map(name=>{
  const m=nameRE.exec(name);assert.ok(m,'unexpected capture filename '+name)
  const [_,sessionKey,route,seg,extra,kind]=m,segment=Number(seg),part=Number(extra??1)
  assert.ok(segment>=1&&part>=1&&(extra===undefined||kind==='log'&&part>=2),'invalid segment numbering '+name)
  return {name,sessionKey,route,segment,part,kind}
 })
 return items.sort((a,b)=>a.route.localeCompare(b.route)||a.segment-b.segment||a.part-b.part)
}
export async function scanThroughput(recordingDir,before,readStatus,nonce,{finalIds=[],freeze={}}={}){
 assert.ok(before?.sessions,'missing pre-scan peer witness')
 const finalSet=new Set(finalIds),files=entries(await readdir(recordingDir)),fileProof={},by={}
 const item=id=>by[id]??={rawCount:0,textCount:0,rawHash:createHash('sha256'),textHash:createHash('sha256'),files:new Set(),pending:0,sessionKey:null}
 const isFinal=id=>finalSet.has(id)||Boolean(freeze[id])
 const routeInfo={}
 const markSession=(id,file)=>{const v=item(id);assert.ok(!v.sessionKey||v.sessionKey===file.sessionKey);v.sessionKey=file.sessionKey}
 async function read(f){const b=await readFile(join(recordingDir,f.name));assert.ok(b.length<=CAP_BYTES,'real file exceeded its 1MiB cap '+f.name);fileProof[f.name]={bytes:b.length,sha256:sha(b),route:f.route,segment:f.segment,part:f.part,kind:f.kind};return b}
 for(const route of ['A','B','C']){
  const list=files.filter(f=>f.route===route),raws=list.filter(f=>f.kind==='raw'),logs=list.filter(f=>f.kind==='log')
  if(!raws.length){assert.equal(logs.length,0);continue}
  const sessionKey=raws[0].sessionKey;assert.ok(list.every(x=>x.sessionKey===sessionKey),'writer identity changed '+route)
  routeInfo[route]=sessionKey
  let oldRawGen=0,oldTextGen=0
  const rawSizes={}
  // A raw cap is frame-aligned. Each finished RAW piece is exact cap bytes.
  // Only the live final file can end during an append.
  for(let k=0;k<raws.length;k++){
   const f=raws[k];assert.equal(f.segment,k+1,'RAW piece gap '+f.name)
   const b=await read(f);rawSizes[f.segment]=b.length
   if(k<raws.length-1)assert.equal(b.length,CAP_BYTES,'short prior RAW slice '+f.name)
   const complete=Math.floor(b.length/FRAME_BYTES)*FRAME_BYTES
   for(let i=0;i<complete;i+=FRAME_BYTES){
    const chunk=b.subarray(i,i+FRAME_BYTES),m=frameRE.exec(chunk.toString('ascii',0,64))
    assert.ok(m&&m[1][0]===route&&before.sessions[m[1]],'unknown/cross generation RAW '+f.name)
    const id=m[1],v=item(id),g=Number(id.slice(1));assert.ok(g>=oldRawGen,'old generation returned in RAW '+id);oldRawGen=g
    assert.ok(chunk.equals(frame(id,v.rawCount+1,nonce)),'RAW exact payload mismatch '+id+' seq '+(v.rawCount+1))
    markSession(id,f);v.rawCount++;v.rawHash.update(chunk);v.files.add(f.name)
   }
   if(complete<b.length){
    assert.equal(k,raws.length-1,'incomplete RAW before last file');const tail=b.subarray(complete)
    const id=Object.keys(before.sessions).filter(id=>id[0]===route&&Number(id.slice(1))>=oldRawGen).find(id=>frame(id,item(id).rawCount+1,nonce).subarray(0,tail.length).equals(tail))
    assert.ok(id&&!isFinal(id),'final or invalid partial RAW frame '+f.name);item(id).pending+=tail.length
   }
  }
  for(const f of logs)assert.ok(raws.some(r=>r.segment===f.segment),'text without matching RAW '+f.name)
  // Text rotates independently. Concatenate the primary .log and -text-N
  // files in numeric order within each underlying RAW segment. Since raw
  // cap is exactly divisible by frame size, each completed raw segment ends
  // at a line boundary. Rejoin any text-part split within the rendered line.
  for(let k=0;k<raws.length;k++){
   const raw=raws[k],parts=logs.filter(f=>f.segment===raw.segment)
   const routeFinal=Object.keys(before.sessions).filter(id=>id[0]===route).every(isFinal)
   if(!parts.length){assert.ok(!routeFinal&&k===raws.length-1,'missing completed text piece '+raw.name);continue}
   const chunks=[]
   for(let j=0;j<parts.length;j++){
    const p=parts[j];assert.equal(p.part,j+1,'text part gap '+p.name)
    const b=await read(p);chunks.push(b)
    if(j<parts.length-1)assert.equal(b.length,CAP_BYTES,'short prior ASCII text slice '+p.name)
   }
   const text=Buffer.concat(chunks).toString('utf8');assert.ok(!text.includes('\ufffd'),'invalid text encoding '+raw.name)
   const lines=text.split('\n');const tail=lines.pop()
   if(tail){assert.ok(!routeFinal&&k===raws.length-1&&tail.length<FRAME_BYTES+64,'incomplete text before final tail '+raw.name)}
   for(const line of lines){
    const ts=tsRE.exec(line);assert.ok(ts,'timestamp prefix absent/corrupt '+raw.name)
    const body=line.slice(ts[0].length)+'\n',m=frameRE.exec(body);assert.ok(m&&m[1][0]===route&&before.sessions[m[1]],'unknown/cross generation text '+raw.name)
    const id=m[1],v=item(id),g=Number(id.slice(1));assert.ok(g>=oldTextGen,'old generation returned in text '+id);oldTextGen=g
    assert.ok(Buffer.from(body,'utf8').equals(frame(id,v.textCount+1,nonce)),'timestamp text exact payload mismatch '+id+' seq '+(v.textCount+1))
    markSession(id,raw);v.textCount++;v.textHash.update(line+'\n','utf8')
   }
  }
 }
 const after=await readStatus();assert.ok(after?.sessions,'missing post-scan peer witness')
 const out={}
 for(const [id,v] of Object.entries(before.sessions)){
  const end=after.sessions[id];assert.ok(end&&end.rx>=v.rx,'invalid peer count progression '+id)
  assert.equal(end.txBytes,0,'unexpected peer TX '+id)
  assert.ok(!end.events.some(e=>e.startsWith('peer-error')||e==='unexpected-exec'||e==='rejected-auth'),'peer error '+id+': '+end.events.join(','))
  const p=item(id),rawSHA256=p.rawHash.digest('hex'),textSHA=p.textHash.digest('hex')
  if(isFinal(id)){
   const exact=freeze[id]?.count??end.rx
   assert.equal(p.rawCount,exact,'RAW exact frame count '+id);assert.equal(p.textCount,exact,'text exact frame count '+id)
   assert.equal(p.pending,0,'partial final '+id);assert.equal(rawSHA256,freeze[id]?.sha??end.sentSHA256,'RAW exact independent peer SHA '+id)
   if(freeze[id])assert.equal(textSHA,freeze[id].textSHA,'timestamp text changed after stop/reconnect '+id)
   else assert.equal(v.rx,end.rx,'peer was not paused for exact scan '+id)
  }else{
   // The peer reports after sendall and the app may be writing/rotating while
   // the scan is in progress. Bound lag by 8 frames (=2s), check exact bytes
   // already persisted, and force strict equality after PAUSE and Stop.
   for(const count of [p.rawCount,p.textCount])assert.ok(count>=Math.max(0,v.rx-8)&&count<=end.rx+1,'bounded active lag violation '+id+' '+count+' vs '+v.rx+'..'+end.rx)
  }
  out[id]={count:p.rawCount,rawBytes:p.rawCount*FRAME_BYTES,rawSHA256,textCount:p.textCount,textSHA,peerCount:end.rx,peerCountBefore:v.rx,peerSHA256:end.sentSHA256,closed:end.closed,paused:end.paused,files:[...p.files],sessionKey:p.sessionKey??routeInfo[id[0]],firstSent:end.firstSent,lastSent:end.lastSent,maxSendGapSeconds:end.maxSendGapSeconds,pending:p.pending}
 }
 Object.defineProperty(out,'fileProof',{value:fileProof,enumerable:false});return out
}
