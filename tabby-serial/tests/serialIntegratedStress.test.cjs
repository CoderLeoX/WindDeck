// Test actual production TS with upstream locked SerialPortStream + MockBinding;
// Angular and BaseSession are lightweight test-only stubs. No hardware access.
const {test}=require('node:test'), assert=require('node:assert/strict')
const {readFileSync}=require('node:fs'), {resolve}=require('node:path'), {createRequire}=require('node:module')
const ts=require('typescript'), {SerialPortStream}=require('@serialport/stream'), {MockBinding}=require('@serialport/binding-mock')
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const tick=()=>new Promise(r=>setImmediate(r)),sleep=ms=>new Promise(r=>setTimeout(r,ms))
class Subject{constructor(){this.data=[];this.listeners=new Set;this.completed=false}next(v){if(!this.completed){this.data.push(v);for(const fn of [...this.listeners])fn(v)}}subscribe(fn){this.listeners.add(fn);return{unsubscribe:()=>this.listeners.delete(fn)}}complete(){this.completed=true;this.listeners.clear()}}
class BaseSession{constructor(logger){this.logger=logger;this.middleware=[];this.loginCalls=0;this.loginScriptProcessor={executeUnconditionalScripts:()=>this.loginCalls++};this.received=[];this.closed=new Subject;this.destroyed=new Subject;this.destroyed$=this.destroyed}setLoginScriptsOptions(){}feedFromTerminal(data){this.write(data)}releaseInitialDataBuffer(){}emitOutput(data){this.received.push(data)}async destroy(){if(this.open){this.open=false;this.closed.next();this.destroyed.next();await this.gracefullyKillProcess()}this.middlewareClosed=true}}
class Processor{start(){this.started=true}resize(){}}
class Dummy{} class SerialService{} class NotificationsService{} class LogService{} class NgZone{} class ProfilesService{}
const stubs={'strip-ansi':x=>x,'@angular/core':{Injector:Dummy,NgZone},rxjs:{Subject},'@serialport/stream':{SerialPortStream},'tabby-core':{NotificationsService,LogService},'tabby-terminal':{BaseSession,TerminalStreamProcessor:Processor,InputProcessor:Dummy,UTF8SplitterMiddleware:Dummy,SessionMiddleware:Dummy},'./services/serial.service':{SerialService}}
function load(relative,custom={}){const file=resolve(__dirname,'../src',relative);const {outputText}=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}});const mod={exports:{}};const local=createRequire(file);new Function('require','module','exports',outputText)(n=>custom[n]??stubs[n]??local(n),mod,mod.exports);return mod.exports}
const windows=load('services/windowsBinding.ts'), payload=load('serialPayload.ts'), recovery=load('services/ch340Recovery.ts',{'./windowsBinding':windows}),deadline=load('../../tabby-terminal/src/recording/serialDeadline.ts')
const {guardWindowsBinding,normalizeWindowsPort,pendingWindowsClose}=windows,{recoverCH340}=recovery
const sender=load('xmodemSender.ts'), receiver=load('xmodemReceiver.ts',{'./xmodemSender':sender}), ymodem=load('ymodemUpload.ts',{'./xmodemSender':sender}), ymodemReceive=load('ymodemReceive.ts',{'./xmodemSender':sender}), zmodem=load('zmodemUpload.ts',{'./xmodemSender':sender}), zmodemReceive=load('zmodemReceive.ts',{'./xmodemSender':sender,'./zmodemUpload':zmodem}), controller=load('xmodemSession.ts',{'./xmodemSender':sender,'./xmodemReceiver':receiver,'./ymodemUpload':ymodem,'./ymodemReceive':ymodemReceive,'./zmodemUpload':zmodem,'./zmodemReceive':zmodemReceive})
const {SerialSession}=load('api.ts',{'./services/windowsBinding':windows,'./serialPayload':payload,'./xmodemSession':controller})
function fake({close=()=>Promise.resolve(),open=()=>Promise.resolve(),vendor='1a86',product='7523',path='COM1',listGate}={}){const log=[];const binding=guardWindowsBinding({async list(){if(listGate)await listGate.promise;return [{path,vendorId:vendor,productId:product}]},async open(opts){log.push(['open',opts]);await open();return {isOpen:true,id:opts.path,async close(){log.push(['close']);this.isOpen=false;await close()},getId(){return this.id}}}});return {binding,log}}
function fixture(name,{openGate,closeGate,closeError,noPort,updateGate,updateError,drainGate,drainHook,readHook,writeHook}={}){MockBinding.createPort(name,{echo:false,record:true,vendorId:'1a86',productId:'7523'});const events=[],messages=[];const raw={list:()=>MockBinding.list(),async open(options){events.push('native open start');if(openGate)await openGate.promise;const port=await MockBinding.open(options);events.push('native open done');const generation=events.filter(x=>x==='native open done').length;const read=port.read.bind(port);port.read=async(...args)=>{const result=await read(...args);if(readHook)await readHook(generation,result);return result};const write=port.write.bind(port);port.write=async data=>{if(writeHook)await writeHook(generation,data);return write(data)};const drain=port.drain.bind(port);port.drain=async()=>{if(drainGate)await drainGate.promise;if(drainHook)await drainHook(generation);return drain()};const update=port.update.bind(port);port.update=async opts=>{if(updateGate)await updateGate.promise;if(updateError)throw updateError;return update(opts)};const original=port.close.bind(port);port.close=async()=>{events.push('native close start');if(closeGate)await closeGate.promise;if(closeError)throw closeError;await original();events.push('native close done')};return port}};const binding=guardWindowsBinding(raw),services=new Map([[LogService,{create:()=>({info(){}})}],[NgZone,{run:cb=>cb()}],[NotificationsService,{error:msg=>messages.push(msg)}],[SerialService,{detectBinding:()=>binding,listPorts:async()=>[]}]]);const profile={options:{port:noPort?'':name,baudrate:115200,databits:8,stopbits:1,parity:'none',rtscts:false,xon:false,xoff:false,xany:false,input:{}}};const injector={get:x=>services.get(x)};return {session:()=>new SerialSession(injector,{options:{...profile.options}}),events,messages,injector,profile}}
class ConnectableComponent{static styles=[];constructor(injector){this.injector=injector;this.hostApp={platform:'Windows'};this.frontend={resetTerminalModes(){},clear(){}};this.translate={instant:x=>x};this.size={columns:80,rows:24};this.writes=[];this.notifications={error:m=>this.writes.push(m),notice:m=>this.writes.push(m)};this.zone={run:cb=>cb()};this.platform={showMessageBox:async()=>({response:0})}}getClosePreparationChildren(){return null}async canClose(){return true}get topmostParent(){return this.parent??null}async initializeSession(){this.isDisconnectedByHand=false;this.reconnectOffered=false}async trackWorkspaceConnectionInitialization(initialize){await initialize()}setSession(s){this.sub?.unsubscribe();this.session=s;this.sub=s?.destroyed$.subscribe(()=>this.onSessionDestroyed())}onSessionDestroyed(){this.setSession(null)}startSpinner(){this.spinning=true}stopSpinner(){this.spinning=false}offerReconnection(){this.reconnectOffered=true}write(m){this.writes.push(m)}async destroy(){this.frontend=undefined;await this.session?.destroy()}}
const logCore=load('../../tabby-terminal/src/recording/dailySessionLog.ts'), recordingCore=load('../../tabby-terminal/src/recording/serialRecording.ts',{'./dailySessionLog':logCore})
const identity=x=>x
const logFixtures=require('./serialTabRecordingFixture.cjs')(load,{logCore,recordingCore,deadline,Dummy,identity})
const {SerialTabComponent}=load('components/serialTab.component.ts',{'@biesbjerg/ngx-translate-extract-marker':{marker:identity},'ansi-colors':{black:{bgRed:identity,bgWhite:identity},red:identity},'@angular/core':logFixtures.angular,'tabby-core':{Platform:{Windows:'Windows'},ProfilesService,SelectorService:Dummy},'tabby-terminal':{ConnectableTerminalTabComponent:ConnectableComponent,BaseTerminalTabComponent:ConnectableComponent,...logFixtures.terminal},'./serialRecordingPanel.component':logFixtures.panel,'../api':{SerialSession,BAUD_RATES:[9600,115200]},'../serialPayload':payload,'../serialRecording':recordingCore,'../services/serial.service':{SerialService},'../services/ch340Recovery':recovery,'../services/serialDeadline':deadline,'./serialTab.component.pug':''})
function tabFixture(name,config){const f=fixture(name,config);const injector={get:s=>s===ProfilesService?{refreshConfigProxyForProfile:x=>x}:f.injector.get(s)};const tab=new SerialTabComponent(injector,{show:async()=>9600});tab.profile=f.profile;return {...f,tab}}
async function until(predicate){for(let n=0;n<100;n++){if(predicate())return;await sleep(2)}throw Error('condition not met')}
const {SOH,EOT,ACK,NAK,CAN,CRC_REQUEST}=sender

test('100 consecutive same COM generations retain exact binary TX/RX and release port',async()=>{
 const f=fixture('COM901');let total=0
 for(let i=0;i<100;i++){
  const s=f.session();await s.start();const bytes=Buffer.from(Array.from({length:256},(_,n)=>(n+i)&255))
  s.setReceiveHexDump(true);assert.equal(s.queuePayload(bytes).accepted,true)
  await until(()=>s.serial.port.recording.length===bytes.length)
  s.serial.port.emitData(bytes);await until(()=>Buffer.concat(s.received).length===bytes.length)
  assert.deepEqual(s.serial.port.recording,bytes);assert.deepEqual(Buffer.concat(s.received),bytes);assert.deepEqual(Buffer.concat(s.receiveBytes.data),bytes)
  total+=bytes.length;await s.destroy();assert.equal(s.serial.isOpen,false)
 }
 assert.equal(total,25600);assert.equal(f.events.filter(x=>x==='native open done').length,100);assert.equal(f.events.filter(x=>x==='native close done').length,100)
})
test('30 pairs of concurrent reconnect gestures preserve one native handle and clean final generation',async()=>{
 const f=tabFixture('COM902'),t=f.tab;await t.initializeSession()
 for(let i=0;i<30;i++){
  const old=t.session;await Promise.all([t.reconnect(),t.reconnect()]);assert.notEqual(t.session,old);assert.equal(t.session.open,true);assert.equal(old.serial.isOpen,false)
  const data=Buffer.from([i,255,0]);assert.equal(t.session.queuePayload(data).accepted,true);await until(()=>t.session.serial.port.recording.length===3);assert.deepEqual(t.session.serial.port.recording,data)
 }
 await t.destroy();await t.finalDestroy;assert.equal(f.events.filter(x=>x==='native open done').length,31);assert.equal(f.events.filter(x=>x==='native close done').length,31)
})
test('native hot unplug during active frame wait aborts transfer, old session cannot send, new clean session can',async()=>{
 const f=fixture('COM903'),s=f.session();await s.start();const p=s.sendXmodem(Buffer.from([1,2,3]),()=>{})
 s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>s.serial.port.recording.length===133)
 s.serial._disconnected(Error('mock surprise removal'));const r=await p;assert.equal(r.status,'failed');await s.destroy();assert.equal(s.queuePayload(Buffer.from('old')).accepted,false)
 const next=f.session();await next.start();next.write(Buffer.from([0,255,1]));await until(()=>next.serial.port.recording.length===3);assert.deepEqual(next.serial.port.recording,Buffer.from([0,255,1]));await next.destroy()
})
test('hot unplug during pending native baud update must keep COM reserved until update callback',async()=>{
 const d=deferred(),f=fixture('COM904',{updateGate:d}),old=f.session();await old.start();const update=old.updateBaudRate(9600)
 let competing
 try{
  await tick();old.serial._disconnected(Error('mock surprise removal'));await until(()=>old.serial.closing || f.events.includes('native close done'));await sleep(10)
  assert.equal(f.events.includes('native close start'),false)
  competing=f.session();await assert.rejects(competing.start(),/already open or closing/)
 } finally {d.resolve();await update.catch(()=>{});await old.destroy().catch(()=>{});await competing?.destroy()}
 const fresh=f.session();await fresh.start();await fresh.destroy()
})
test('close failure remains quarantined across repeated competing session attempts',async()=>{
 const f=fixture('COM905',{closeError:Error('CloseHandle failure')}),s=f.session();await s.start();await assert.rejects(s.destroy())
 for(let i=0;i<20;i++){const competing=f.session();await assert.rejects(competing.start(),/Restart the application/);await competing.destroy()}
 assert.equal(f.events.filter(x=>x==='native open start').length,1);assert.equal(f.events.filter(x=>x==='native close start').length,1)
})

test('hot unplug while baud never returns: tab removal bounded, COM lease retained until late settlement', {timeout:3000},async()=>{
 const d=deferred(),f=tabFixture('COM906',{updateGate:d}),t=f.tab;t.operationTimeoutMs=20;await t.initializeSession();const old=t.session,update=old.updateBaudRate(9600)
 try {
  await tick();old.serial._disconnected(Error('mock surprise removal'))
  const start=Date.now();await t.destroy();assert.equal(t.frontend,undefined);assert.ok(Date.now()-start<500)
  await sleep(30);assert.ok(t.writes.some(x=>x.includes('Serial close did not complete')))
  for(let i=0;i<10;i++){const other=f.session();await assert.rejects(other.start(),/already open or closing/);await other.destroy()}
  assert.equal(f.events.filter(x=>x==='native open start').length,1);assert.equal(f.events.includes('native close start'),false)
 } finally {d.resolve();await update.catch(()=>{});await old.destroy().catch(()=>{})}
 const fresh=f.session();await fresh.start();await fresh.destroy()
})

test('native close callback must not release same COM before the old read callback settles',async()=>{
 const {mkdtemp,readFile,rm}=require('node:fs/promises'),{tmpdir}=require('node:os'),{join}=require('node:path')
 const dir=await mkdtemp(join(tmpdir(),'winddeck-native-late-rx-')),entered=deferred(),released=deferred()
 const f=fixture('COM907',{readHook:async(generation,result)=>{
    if(generation===1&&result.bytesRead){entered.resolve();await released.promise}
 }})
 const c=new recordingCore.SerialRecordingController()
 const old=f.session();old.profile.name='fixture';old.profile.options.recording={autoStart:true,directory:dir}
 old.setRecordingController(c)
 let competing,fresh,closing
 try{
    await old.start();old.serial.port.emitData(Buffer.from('old'));await entered.promise
    closing=old.destroy();await until(()=>f.events.includes('native close done'))
    competing=f.session();competing.setRecordingController(c)
    const earlyOpen=await competing.start().then(()=>true,e=>{assert.match(String(e),/already open or closing/);return false})
    if(earlyOpen){
       // Show the consequence of the premature native lease release. Hardware
       // delivered old RX before close, but the old callback is still suspended.
       competing.serial.port.emitData(Buffer.from('new'));await until(()=>c.status.acceptedBytes===3)
       released.resolve();await closing;await until(()=>c.status.acceptedBytes===6)
       await competing.destroy()
       const ended=await c.stop()
       const received=await readFile(ended.rawPath,'utf8')
       assert.fail('premature reopen; raw receive order='+received)
    }
    released.resolve();await closing;await competing.destroy()
    fresh=f.session();fresh.setRecordingController(c);await fresh.start()
    fresh.serial.port.emitData(Buffer.from('new'));await until(()=>c.status.acceptedBytes===6)
    await fresh.destroy()
    const ended=await c.stop()
    assert.equal(await readFile(ended.rawPath,'utf8'),'oldnew')
 }finally{released.resolve();await old.destroy();await competing?.destroy();await fresh?.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
})

test('old native write and queued ordinary TX cannot overtake close and reconnect',async()=>{
 const entered=deferred(),released=deferred(),f=fixture('COM908',{writeHook:async generation=>{
    if(generation===1){entered.resolve();await released.promise}
 }})
 const old=f.session()
 let competing,fresh,closing
 try{
    await old.start()
    old.write(Buffer.from('pending'));old.write(Buffer.from('queued'))
    await entered.promise
    closing=old.destroy();await until(()=>f.events.includes('native close done'))
    competing=f.session();await assert.rejects(competing.start(),/already open or closing/)
    assert.equal(old.queuePayload(Buffer.from('late')).accepted,false)
    released.resolve();await closing;await competing.destroy()
    fresh=f.session();await fresh.start()
    old.write(Buffer.from('stale'))
    fresh.write(Buffer.from([0,255,13]));await until(()=>fresh.serial.port.recording.length===3)
    assert.deepEqual(fresh.serial.port.recording,Buffer.from([0,255,13]))
    assert.equal(old.serial.port.recording.length,0)
 }finally{released.resolve();await old.destroy();await competing?.destroy();await fresh?.destroy()}
})

test('late native drain callback retains lease after native close; rejection settles safely',async()=>{
 const entered=deferred(),released=deferred(),f=fixture('COM909',{drainHook:async generation=>{
    if(generation===1){entered.resolve();await released.promise}
 }})
 const old=f.session()
 let competing,fresh
 try{
    await old.start()
    const drain=new Promise(resolve=>old.serial.drain(resolve))
    await entered.promise
    const closing=old.destroy();await until(()=>f.events.includes('native close done'))
    competing=f.session();await assert.rejects(competing.start(),/already open or closing/)
    released.resolve();await drain;await closing;await competing.destroy()
    fresh=f.session();await fresh.start();await fresh.destroy()
 }finally{released.resolve();await old.destroy();await competing?.destroy();await fresh?.destroy()}
})

test('hung old RX completion after native close keeps lease but serial tab can still be removed', {timeout:3000},async()=>{
 const entered=deferred(),released=deferred(),f=tabFixture('COM910',{readHook:async(generation,result)=>{
    if(generation===1&&result.bytesRead){entered.resolve();await released.promise}
 }}),t=f.tab
 t.operationTimeoutMs=20
 let old,fresh
 try{
    await t.initializeSession();old=t.session
    old.serial.port.emitData(Buffer.from('old'));await entered.promise
    const start=Date.now();await t.destroy();assert.equal(t.frontend,undefined)
    assert.ok(Date.now()-start<500)
    await sleep(30);assert.ok(t.writes.some(x=>x.includes('Serial close did not complete')))
    for(let i=0;i<10;i++){
       const other=f.session();await assert.rejects(other.start(),/already open or closing/);await other.destroy()
    }
    assert.equal(f.events.filter(x=>x==='native open done').length,1)
    assert.equal(f.events.filter(x=>x==='native close done').length,1)
    released.resolve();await old.destroy()
    fresh=f.session();await fresh.start();await fresh.destroy()
 }finally{released.resolve();await old?.destroy();await fresh?.destroy()}
})
