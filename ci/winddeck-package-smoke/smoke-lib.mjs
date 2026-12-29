import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,stat,readdir} from 'node:fs/promises'
import {resolve,relative,isAbsolute,sep,join} from 'node:path'
import {fileURLToPath} from 'node:url'
export const delay=ms=>new Promise(r=>setTimeout(r,ms))
export async function poll(fn, timeout=30000, interval=100){
 const end=Date.now()+timeout
 do{const result=await fn();if(result)return result;await delay(interval)}while(Date.now()<end)
 throw Error('Timed out waiting for required smoke condition')
}
export function samePath(a,b,windows=process.platform==='win32'){
 const normalize=p=>windows?resolve(p).toLowerCase():resolve(p)
 return normalize(a)===normalize(b)
}
export function inside(root,path){
 const rel=relative(resolve(root),resolve(path))
 return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))
}
export function fixtureConfig({port,keyType,digest,user,password}){
 assert.ok(Number.isInteger(port)&&port>0&&port<=65535)
 assert.ok(keyType&&digest&&user&&password)
 return {profiles:[{id:'ssh:package-smoke',name:'Synthetic package smoke',type:'ssh',options:{
  host:'127.0.0.1',port,user,auth:'password',password,x11:false,agentForward:false,privateKeys:[],scripts:[],reuseSession:false
 }}],ssh:{verifyHostKeys:true,knownHosts:[{host:'127.0.0.1',port,type:keyType,digest}]},appearance:{frame:'native'},hacks:{disableGPU:true}}
}
export async function snapshot(root){
 const result={}
 async function visit(dir){
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const file=resolve(dir,entry.name)
   if(entry.isSymbolicLink())throw Error('Unexpected symlink in synthetic sentinel tree')
   if(entry.isDirectory())await visit(file)
   else if(entry.isFile()){const s=await stat(file);result[relative(root,file)]={sha256:createHash('sha256').update(await readFile(file)).digest('hex'),mtime:s.mtimeMs}}
  }
 }
 await visit(root);return result
}
export class CDP {
 constructor(url){this.ws=new WebSocket(url);this.next=0;this.waiting=new Map();this.events=[]
  this.ready=new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('CDP connection timeout')),5000);const done=fn=>()=>{clearTimeout(t);fn()};this.ws.addEventListener('open',done(resolve),{once:true});this.ws.addEventListener('error',done(()=>reject(Error('CDP connection failed'))),{once:true});this.ws.addEventListener('close',done(()=>reject(Error('CDP closed'))),{once:true})});this.ready.catch(()=>{})
  this.ws.addEventListener('message',e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.id){const cb=this.waiting.get(m.id);if(cb){this.waiting.delete(m.id);m.error?cb.reject(Error('CDP command failed')):cb.resolve(m.result)}}else if(m.method==='Runtime.consoleAPICalled'){this.events.push(m.params.args?.map(v=>v.value??v.description??'').join(' ')??'')}else if(m.method==='Runtime.exceptionThrown'){const d=m.params.exceptionDetails;this.events.push(d.exception?.description??d.text??'Renderer exception')}})
 }
 async call(method,params={}){
   await this.ready;const id=++this.next
   return new Promise((resolve,reject)=>{const t=setTimeout(()=>{this.waiting.delete(id);reject(Error('CDP timed out: '+method))},15000);this.waiting.set(id,{resolve:v=>{clearTimeout(t);resolve(v)},reject:e=>{clearTimeout(t);reject(e)}});this.ws.send(JSON.stringify({id,method,params}))})
 }
 async eval(expression){const r=await this.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('Renderer evaluation failed');return r.result.value}
 close(){for(const cb of this.waiting.values())cb.reject(Error('CDP closed'));this.waiting.clear();this.ws.close()}
}

export const SSH_EVENTS=['password-auth','session-channel','pty','shell','ready-sent','nonce-received','echo-sent']
export function checkEventPrefix(events){
 assert.ok(Array.isArray(events));assert.deepEqual(events,SSH_EVENTS.slice(0,events.length),'Unexpected SSH event (rejected auth or unexpected ordering)')
 return events.length
}
export function validatePage(url,exeDir){
 const u=new URL(url);assert.equal(u.protocol,'file:');assert.equal(u.hostname,'')
 assert.ok(inside(join(exeDir,'resources','app.asar'),fileURLToPath(u)),'CDP page not in selected package app.asar')
}
// Attach lifecycle listeners immediately, including async spawn errors. No unhandled rejection.
export function watchChild(child,label){
 const state={done:false,error:null};state.exit=new Promise(resolve=>{
  const finish=(error)=>{if(state.done)return;state.done=true;state.error=error;resolve()}
  child.once('error',()=>finish(Error(label+' spawn failed')));child.once('exit',(code)=>finish(Error(label+' exited: '+code)))
 })
 state.check=()=>{if(state.done)throw state.error};return state
}
export async function stopOwned(child,state){
 if(!child||!state||state.done)return
 child.kill()
 await Promise.race([state.exit,delay(5000)])
 if(!state.done)throw Error('Owned child did not exit after bounded cleanup')
}

// Both externally supplied config env values are intentional traps. The packaged
// portable entry point must overwrite them with the fresh portable userData path.
export function portableFixturePaths(exe,root,newEnv,marker='data-winddeck'){
 const portable=join(resolve(exe,'..'),marker)
 const old=join(root,'roaming','Tabby'),newOverride=join(root,'new-env-override')
 assert.notEqual(newEnv,'TABBY_CONFIG_DIRECTORY')
 return {portable,old,newOverride,configFile:join(portable,'config.yaml'),traps:{TABBY_CONFIG_DIRECTORY:old,[newEnv]:newOverride}}
}
