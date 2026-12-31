// Independent audit-only scanner for actual size+calendar rotations. No
// application code imported. Concatenate RAW and timestamp-stripped UTF-8
// bodies by stable writer identity, preserving exact generation and order.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
export const FRAME_BYTES=512
export const CAP_BYTES=1048576
export const dayFiles=(fileProof,day)=>Object.fromEntries(Object.entries(fileProof).filter(([,f])=>f.date===day))
export const dayBytes=(files)=>Object.values(files).reduce((n,f)=>n+f.bytes,0)
export function assertFrozenDay(fileProof,day,frozen){assert.deepEqual(dayFiles(fileProof,day),frozen,'completed local-day files changed')}
const sha=b=>createHash('sha256').update(b).digest('hex')
const decoder=new TextDecoder('utf-8',{fatal:true})
const unicode=Buffer.from('中文🙂é','utf8')
export function frame(id,n,nonce){
 assert.match(id,/^[ABC][1-9]$/);assert.ok(Number.isInteger(n)&&n>=1&&n<1e6);assert.match(nonce,/^SMOKE_[a-f0-9]{16}$/)
 const h=Buffer.from('WD_SOAK_'+id+'_'+String(n).padStart(6,'0')+'_'+nonce+'_','ascii')
 return Buffer.concat([h,unicode,Buffer.alloc(FRAME_BYTES-h.length-unicode.length-2,46),Buffer.from('\r\n')])
}
const nameRE=/^(WD-SOAK-([ABC])-(?:\d+|COM293))-(\d{4}-\d{2}-\d{2})-([a-f0-9]{16})-(\d{4})(?:-text-(\d{4}))?\.(raw|log)$/
const frameRE=/^WD_SOAK_([ABC][1-9])_(\d{6})_/
const tsRE=/^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3}) ([+-]\d{2}:\d{2})\] /
function entries(names){
 return names.filter(n=>/\.raw$|\.log$/.test(n)).map(name=>{
  const m=nameRE.exec(name);assert.ok(m,'unexpected capture filename '+name)
  const [_,prefix,route,date,id,seg,extra,kind]=m,segment=Number(seg),part=Number(extra??1)
  assert.ok(segment>=1&&part>=1&&(extra===undefined||kind==='log'&&part>=2),'invalid segment numbering '+name)
  return {name,sessionKey:prefix+'-'+id,route,date,segment,part,kind}
 }).sort((a,b)=>a.route.localeCompare(b.route)||a.segment-b.segment||a.part-b.part)
}
export async function scanThroughput(recordingDir,before,readStatus,nonce,{finalIds=[],freeze={}}={}){
 assert.ok(before?.sessions,'missing pre-scan peer witness')
 const finalSet=new Set(finalIds),files=entries(await readdir(recordingDir)),fileProof={},by={},calendar={},routeInfo={}
 const item=id=>by[id]??={rawCount:0,textCount:0,rawHash:createHash('sha256'),textHash:createHash('sha256'),files:new Set(),pending:0,sessionKey:null}
 const isFinal=id=>finalSet.has(id)||Boolean(freeze[id])
 const mark=(id,f)=>{const v=item(id);assert.ok(!v.sessionKey||v.sessionKey===f.sessionKey);v.sessionKey=f.sessionKey;v.files.add(f.name)}
 async function read(f){const b=await readFile(join(recordingDir,f.name));assert.ok(b.length<=CAP_BYTES,'real file exceeded cap '+f.name);fileProof[f.name]={bytes:b.length,sha256:sha(b),route:f.route,date:f.date,segment:f.segment,part:f.part,kind:f.kind};return b}
 for(const route of ['A','B','C']){
  const list=files.filter(f=>f.route===route),raws=list.filter(f=>f.kind==='raw'),logs=list.filter(f=>f.kind==='log')
  if(!raws.length){assert.equal(logs.length,0);continue}
  const sessionKey=raws[0].sessionKey;assert.ok(list.every(x=>x.sessionKey===sessionKey),'writer identity changed '+route);routeInfo[route]=sessionKey
  const routeFinal=Object.keys(before.sessions).filter(id=>id[0]===route).every(isFinal)
  const rawChunks=[],rawOffsets=[],dates=[],dateBoundaries=[];let byteOffset=0
  for(let k=0;k<raws.length;k++){
   const f=raws[k];assert.equal(f.segment,k+1,'RAW piece gap '+f.name)
   if(k){assert.ok(f.date>=raws[k-1].date,'file local day moved backwards');if(f.date!==raws[k-1].date){dates.push(f.date);dateBoundaries.push({oldDate:raws[k-1].date,newDate:f.date,oldSegment:raws[k-1].segment,newSegment:f.segment,streamOffset:byteOffset,oldRawFile:raws[k-1].name,newRawFile:f.name})}}else dates.push(f.date)
   const b=await read(f)
   if(k<raws.length-1&&raws[k+1].date===f.date)assert.equal(b.length,CAP_BYTES,'short prior same-day RAW slice '+f.name)
   if(k<raws.length-1)assert.ok(b.length>0,'empty finished RAW slice '+f.name)
   rawOffsets.push({f,start:byteOffset,end:byteOffset+b.length});rawChunks.push(b);byteOffset+=b.length
  }
  const raw=Buffer.concat(rawChunks),rawFrames=Math.floor(raw.length/FRAME_BYTES)
  let oldRawGen=0
  for(let i=0;i<rawFrames;i++){
   const start=i*FRAME_BYTES,chunk=raw.subarray(start,start+FRAME_BYTES),m=frameRE.exec(chunk.toString('ascii',0,64))
   assert.ok(m&&m[1][0]===route&&before.sessions[m[1]],'unknown/cross generation RAW '+route)
   const id=m[1],v=item(id),g=Number(id.slice(1));assert.ok(g>=oldRawGen,'old generation returned in RAW '+id);oldRawGen=g
   assert.ok(chunk.equals(frame(id,v.rawCount+1,nonce)),'RAW exact payload mismatch '+id+' seq '+(v.rawCount+1));v.rawCount++;v.rawHash.update(chunk)
   for(const o of rawOffsets)if(o.start<start+FRAME_BYTES&&o.end>start)mark(id,o.f)
  }
  if(raw.length%FRAME_BYTES){
   const tail=raw.subarray(rawFrames*FRAME_BYTES),id=Object.keys(before.sessions).filter(id=>id[0]===route&&Number(id.slice(1))>=oldRawGen).find(id=>frame(id,item(id).rawCount+1,nonce).subarray(0,tail.length).equals(tail))
   assert.ok(id&&!isFinal(id),'final or invalid partial RAW frame '+route);item(id).pending+=tail.length
  }
  for(const f of logs)assert.ok(raws.some(r=>r.segment===f.segment&&r.date===f.date),'text without matching RAW '+f.name)
  // Writer resets line-prefix state at a RAW day/size boundary; an
  // incomplete line may receive a second timestamp in its next segment.
  // Verify each actual prefix belongs to its file day, strip only that
  // generated prefix, and rejoin the original full UTF-8 payload across
  // *all* date, RAW size and independently split text files.
  const bodyChunks=[],decorations=[],prefixes=[];let textOffset=0
  for(let k=0;k<raws.length;k++){
   const rawFile=raws[k],parts=logs.filter(f=>f.segment===rawFile.segment),activeLast=!routeFinal&&k===raws.length-1
   if(!parts.length){assert.ok(activeLast,'missing completed text piece '+rawFile.name);continue}
   const chunks=[]
   for(let j=0;j<parts.length;j++){
    const p=parts[j];assert.equal(p.part,j+1,'text part gap '+p.name)
    const b=await read(p)
    // Unicode scalar boundaries can leave at most 3 unused bytes.
    if(j<parts.length-1)assert.ok(b.length>=CAP_BYTES-3,'short prior UTF-8 text slice '+p.name)
    // Completed files must be standalone UTF-8. The active tail may be
    // observed while a write is ongoing; strict full equality at pause.
    if(!activeLast||j<parts.length-1)decoder.decode(b)
    chunks.push(b)
   }
   const whole=Buffer.concat(chunks)
   let text
   try{text=decoder.decode(whole)}catch(err){if(!activeLast)throw err;for(let trim=1;trim<=3;trim++){try{text=decoder.decode(whole.subarray(0,whole.length-trim));break}catch{}}assert.ok(text!==undefined,'invalid active UTF-8 beyond one scalar')}
   for(const piece of text.split(/(?<=\n)/).filter(Boolean)){
    const m=tsRE.exec(piece)
    if(!m){assert.ok(activeLast&&piece.length<35&&!piece.includes('\n')&&text.endsWith(piece)&&piece.startsWith('['),'timestamp prefix absent/corrupt '+rawFile.name);continue}
    assert.equal(m[1],rawFile.date,'timestamp/filename day mismatch '+rawFile.name)
    const stamp=Date.parse(m[1]+'T'+m[2]+m[3]);assert.ok(Number.isFinite(stamp),'invalid actual timestamp')
    const body=Buffer.from(piece.slice(m[0].length),'utf8'),decorated=Buffer.from(piece,'utf8')
    assert.ok(body.length<=FRAME_BYTES,'incorrect text fragment length')
    if(body.length){const lo=textOffset,hi=lo+body.length;assert.equal(Math.floor(lo/FRAME_BYTES),Math.floor((hi-1)/FRAME_BYTES),'text fragment crosses logical frame');decorations.push({offset:lo,bytes:decorated});bodyChunks.push(body);textOffset=hi}
    prefixes.push({date:m[1],offset:m[3],stamp})
   }
  }
  const body=Buffer.concat(bodyChunks),textFrames=Math.floor(body.length/FRAME_BYTES)
  let oldTextGen=0,di=0
  for(let i=0;i<textFrames;i++){
   const start=i*FRAME_BYTES,chunk=body.subarray(start,start+FRAME_BYTES),m=frameRE.exec(chunk.toString('ascii',0,64))
   assert.ok(m&&m[1][0]===route&&before.sessions[m[1]],'unknown/cross generation text '+route)
   const id=m[1],v=item(id),g=Number(id.slice(1));assert.ok(g>=oldTextGen,'old generation returned in text '+id);oldTextGen=g
   assert.ok(chunk.equals(frame(id,v.textCount+1,nonce)),'timestamp text exact payload mismatch '+id+' seq '+(v.textCount+1))
   while(di<decorations.length&&decorations[di].offset<start+FRAME_BYTES){assert.ok(decorations[di].offset>=start);v.textHash.update(decorations[di++].bytes)}
   v.textCount++
  }
  if(body.length%FRAME_BYTES){assert.ok(!routeFinal,'incomplete final text '+route);const tail=body.subarray(textFrames*FRAME_BYTES),id=Object.keys(before.sessions).filter(id=>id[0]===route&&Number(id.slice(1))>=oldTextGen).find(id=>frame(id,item(id).textCount+1,nonce).subarray(0,tail.length).equals(tail));assert.ok(id&&!isFinal(id),'invalid final text tail '+route)}
  // Bound evidence: summarize dates/counts and offsets, not all timestamps.
  const prefixCounts=Object.fromEntries(dates.map(date=>[date,prefixes.filter(p=>p.date===date).length]))
  const dayStamps=Object.fromEntries(dates.map(date=>{const p=prefixes.filter(item=>item.date===date);return [date,{first:p[0]?.stamp,last:p.at(-1)?.stamp}]}))
  calendar[route]={dates,dateBoundaries,prefixCounts,dayStamps,offsets:[...new Set(prefixes.map(p=>p.offset))],firstStamp:prefixes[0]?.stamp,lastStamp:prefixes.at(-1)?.stamp}
 }
 const after=await readStatus();assert.ok(after?.sessions,'missing post-scan peer witness')
 const out={}
 for(const [id,v] of Object.entries(before.sessions)){
  const end=after.sessions[id];assert.ok(end&&end.rx>=v.rx,'invalid peer count progression '+id);assert.equal(end.txBytes,0,'unexpected peer TX '+id)
  assert.ok(!end.events.some(e=>e.startsWith('peer-error')||e==='unexpected-exec'||e==='rejected-auth'),'peer error '+id+': '+end.events.join(','))
  const p=item(id),rawSHA256=p.rawHash.digest('hex'),textSHA=p.textHash.digest('hex')
  if(isFinal(id)){
   const exact=freeze[id]?.count??end.rx
   assert.equal(p.rawCount,exact,'RAW exact frame count '+id);assert.equal(p.textCount,exact,'text exact frame count '+id);assert.equal(p.pending,0,'partial final '+id);assert.equal(rawSHA256,freeze[id]?.sha??end.sentSHA256,'RAW exact independent peer SHA '+id)
   if(freeze[id])assert.equal(textSHA,freeze[id].textSHA,'timestamp text changed after stop/reconnect '+id);else assert.equal(v.rx,end.rx,'peer was not paused for exact scan '+id)
  }else{
   for(const count of [p.rawCount,p.textCount])assert.ok(count>=Math.max(0,v.rx-8)&&count<=end.rx+1,'bounded active lag violation '+id+' '+count+' vs '+v.rx+'..'+end.rx)
  }
  out[id]={count:p.rawCount,rawBytes:p.rawCount*FRAME_BYTES,rawSHA256,textCount:p.textCount,textSHA,peerCount:end.rx,peerCountBefore:v.rx,peerSHA256:end.sentSHA256,closed:end.closed,paused:end.paused,files:[...p.files],sessionKey:p.sessionKey??routeInfo[id[0]],firstSent:end.firstSent,lastSent:end.lastSent,maxSendGapSeconds:end.maxSendGapSeconds,pending:p.pending}
 }
 Object.defineProperty(out,'fileProof',{value:fileProof,enumerable:false});Object.defineProperty(out,'calendar',{value:calendar,enumerable:false});return out
}
