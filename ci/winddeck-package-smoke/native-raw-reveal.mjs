import assert from 'node:assert/strict'
import {readFile,lstat,realpath} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'

const sha=b=>createHash('sha256').update(b).digest('hex')
const same=(a,b)=>a.toLowerCase()===b.toLowerCase()

// No code-page-dependent path decoding: require the precise canonical wire
// encoding, strict UTF-8, and the same JSON shape checked below.
export function decodeNativeRawWitness(stdout){
 const match=stdout.trim().match(/^WD_RAW_NATIVE_V1:([A-Za-z0-9+/]+={0,2})$/)
 assert.ok(match,'Missing exact native RAW witness transport')
 const wire=Buffer.from(match[1],'base64')
 assert.equal(wire.toString('base64'),match[1],'Noncanonical native RAW witness transport')
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(wire))
}

/** This is only the native OS witness; caller must perform a genuine trusted
 * click on the package's actual button. No alternate path reveals the file. */
export function createNativeRawReveal({run,getOwnerPid,exe,recordingDir,evidenceDir,scope}){
 const baselineFile=join(evidenceDir,'native-raw-reveal-'+scope+'-baseline.json')
 let initialized=false
 async function native(Action,expected){
   const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
     fileURLToPath(new URL('./logging-native-raw-reveal.ps1',import.meta.url)),
     '-OwnerPid',String(getOwnerPid()),'-Exe',exe,'-Directory',recordingDir,'-BaselineFile',baselineFile,'-Action',Action]
   if(expected)args.push('-ExpectedPath',expected)
   const {stdout}=await run('powershell.exe',args,{windowsHide:true,timeout:35000})
   const answer=decodeNativeRawWitness(stdout)
   assert.ok(answer.pass&&answer.action===Action,'Native Explorer witness failed')
   return answer
 }
 return {
   async verifyWaiting(expected,label,actualClick,waitForMessage){
     assert.ok((await lstat(expected)).isFile(),'Expected real regular RAW file')
     const actual=await realpath(expected),root=await realpath(recordingDir)
     assert.ok(same(dirname(actual),root)&&actual.toLowerCase().endsWith('.raw'),'Expected exact in-directory RAW path')
     if(!initialized){await native('Baseline');initialized=true}
     assert.equal((await native('Prepare')).fixtureOpenBeforeClick,0)
     const prior=await readFile(actual)
     assert.equal(prior.length,0,'Waiting gate requires an actual empty RAW writer')
     let verified=false
     try{
       await actualClick()
       const message=await waitForMessage()
       assert.match(message,/Wait for RX.*Open log directory/)
       const none=await native('ObserveNone')
       assert.ok(none.noFixtureWindow&&none.checks>=2,'Unexpected native Explorer route')
       const after=await readFile(actual)
       assert.ok(prior.equals(after),'Waiting action changed held writer data')
       verified=true
       return {label,path:actual,bytes:0,sha256:sha(after),waitingForRX:true,
         nativeExplorer:false,noFixtureWindow:true,checks:none.checks,message}
     }finally{
       if(!verified)await native('Prepare').catch(error=>console.error('RAW_WAIT_CLEANUP_FAILED',error?.name??'Error'))
     }
   },
   async verify(expected,label,actualClick){
     assert.ok((await lstat(expected)).isFile(),'Expected real regular RAW file')
     const actual=await realpath(expected),root=await realpath(recordingDir)
     assert.ok(same(dirname(actual),root)&&actual.toLowerCase().endsWith('.raw'),'Expected exact in-directory RAW path')
     if(!initialized){await native('Baseline');initialized=true}
     assert.equal((await native('Prepare')).fixtureOpenBeforeClick,0)
     const prior=await readFile(actual)
     let verified=false
     try{
       await actualClick()
       const nativeResult=await native('Verify',actual)
       assert.ok(nativeResult.nativeExplorer&&nativeResult.count===1&&!nativeResult.priorWindow&&nativeResult.closedOwned)
       assert.ok(same(await realpath(nativeResult.selected),actual),'Explorer selected a different file')
       assert.ok(same(await realpath(nativeResult.folder),root),'Explorer selected in a different directory')
       const after=await readFile(actual)
       assert.ok(prior.equals(after),'RAW reveal changed the held writer data')
       verified=true
       return {label,path:actual,bytes:after.length,sha256:sha(after),nativeExplorer:true,selected:nativeResult.selected,
         singleSelection:true,closedOwned:true,priorWindow:false}
     }finally{
       // A failing witness must not leave a synthetic Explorer window open.
       // Prepare only closes fixture-directory windows not present at baseline.
       if(!verified)await native('Prepare').catch(error=>console.error('RAW_REVEAL_CLEANUP_FAILED',error?.name??'Error'))
     }
   },
 }
}
