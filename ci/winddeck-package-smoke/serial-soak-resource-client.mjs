import assert from 'node:assert/strict'
import {readFile,writeFile,rename} from 'node:fs/promises'
import {resolve,relative,isAbsolute,sep,join,basename,dirname} from 'node:path'
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const contained=(root,p)=>{const r=relative(resolve(root),resolve(p));return r!==''&&r!=='..'&&!r.startsWith('..'+sep)&&!isAbsolute(r)}
export async function openResourceSampler({dir,runnerTemp,token,appPid,exe,logRoot,timeoutMs=20000}){
 assert.ok(dir&&runnerTemp&&contained(runnerTemp,dir)&&/^serial-resource-sampler-[0-9a-f]{32}$/.test(basename(dir)))
 assert.ok(exe&&contained(runnerTemp,exe)&&basename(exe)==='WindDeck.exe'&&contained(runnerTemp,logRoot)&&resolve(logRoot).toLowerCase()===resolve(dirname(exe),'data-winddeck','WD-SERIAL-LONG-SOAK-logs').toLowerCase())
 assert.match(token,/^[0-9a-f]{32}$/);assert.ok(Number.isSafeInteger(appPid)&&appPid>0)
 assert.ok(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=20000)
 const ready=JSON.parse(await readFile(join(dir,'ready.json'),'utf8'))
 assert.ok(ready.schema===1&&ready.ready===true&&ready.token===token&&Number.isSafeInteger(ready.samplerPid)&&ready.samplerPid>0&&ready.samplerPid!==appPid&&ready.ownProcessProbe===true&&ready.diskProbe===true&&Number.isFinite(ready.warmMs)&&ready.warmMs>=0&&Number.isFinite(Date.parse(ready.utc)))
 let sequence=0
 const proof={samplerPid:ready.samplerPid,preClockReady:true,warmMs:ready.warmMs,readyUtc:ready.utc,ownProcessProbe:ready.ownProcessProbe,diskProbe:ready.diskProbe}
 return {proof,async request(action){
  assert.ok(action==='resources'||action==='exclusive');const id=String(++sequence).padStart(6,'0');assert.match(id,/^[0-9]{6}$/)
  const request=join(dir,'request-'+id+'.json');await writeFile(request+'.tmp',JSON.stringify({schema:1,id,token,action,appPid,logRoot}),{flag:'wx'});await rename(request+'.tmp',request)
  const start=performance.now(),response=join(dir,'response-'+id+'.json')
  while(performance.now()-start<timeoutMs){
   let raw;try{raw=await readFile(response,'utf8')}catch(e){if(e?.code!=='ENOENT')throw e;await sleep(60);continue}
   const r=JSON.parse(raw);assert.ok(r.schema===1&&r.id===id&&r.token===token&&r.action===action&&r.samplerPid===ready.samplerPid&&Number.isFinite(r.elapsedMs)&&r.elapsedMs>=0,'Exact resource response identity mismatch')
   if(!r.ok){const e=Error('Owned host sampler request failed');e.samplerStage=typeof r.stage==='string'&&/^[a-z-]{1,48}$/.test(r.stage)?r.stage:null;e.samplerErrorType=typeof r.errorType==='string'&&/^[A-Za-z0-9]{1,64}$/.test(r.errorType)?r.errorType:null;throw e}
   assert.ok(r.payload&&typeof r.payload==='object');return{payload:r.payload,id,samplerPid:r.samplerPid,queryMs:r.elapsedMs,responseMs:Math.round(performance.now()-start)}
  }
  const e=Error('Owned host resource response timeout');e.code='ETIMEDOUT';e.samplerStage='response-timeout';throw e
 }}
}
