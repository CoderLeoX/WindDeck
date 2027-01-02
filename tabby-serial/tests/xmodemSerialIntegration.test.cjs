// Test actual production TS with upstream locked SerialPortStream + MockBinding;
// Angular and BaseSession are lightweight test-only stubs. No hardware access.
const {test}=require('node:test'), assert=require('node:assert/strict')
const {readFileSync}=require('node:fs'), {resolve}=require('node:path'), {createRequire}=require('node:module')
const ts=require('typescript'), {SerialPortStream}=require('@serialport/stream'), {MockBinding}=require('@serialport/binding-mock')
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const tick=()=>new Promise(r=>setImmediate(r)),sleep=ms=>new Promise(r=>setTimeout(r,ms))
class Subject{constructor(){this.data=[];this.listeners=new Set;this.completed=false}next(v){if(!this.completed){this.data.push(v);for(const fn of [...this.listeners])fn(v)}}subscribe(fn){this.listeners.add(fn);return{unsubscribe:()=>this.listeners.delete(fn)}}complete(){this.completed=true;this.listeners.clear()}}
class BaseSession{constructor(logger){this.logger=logger;this.middleware=[];this.loginCalls=0;this.loginScriptProcessor={executeUnconditionalScripts:()=>this.loginCalls++};this.received=[];this.receivedIngress=[];this.closed=new Subject;this.destroyed=new Subject;this.destroyed$=this.destroyed}setLoginScriptsOptions(){}feedFromTerminal(data){this.write(data)}releaseInitialDataBuffer(){}emitOutput(data,receivedAt){this.received.push(data);if(receivedAt!==undefined)this.receivedIngress.push({data:Buffer.from(data),receivedAt})}async destroy(){if(this.open){this.open=false;this.closed.next();this.destroyed.next();await this.gracefullyKillProcess()}this.middlewareClosed=true}}
class Processor{start(){this.started=true}resize(){}}
class Dummy{} class SerialService{} class NotificationsService{} class LogService{} class NgZone{} class ProfilesService{}
const stubs={'strip-ansi':x=>x,'@angular/core':{Injector:Dummy,NgZone},rxjs:{Subject},'@serialport/stream':{SerialPortStream},'tabby-core':{NotificationsService,LogService},'tabby-terminal':{BaseSession,TerminalStreamProcessor:Processor,InputProcessor:Dummy,UTF8SplitterMiddleware:Dummy,SessionMiddleware:Dummy},'./services/serial.service':{SerialService}}
function load(relative,custom={}){const file=resolve(__dirname,'../src',relative);const {outputText}=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}});const mod={exports:{}};const local=createRequire(file);new Function('require','module','exports',outputText)(n=>custom[n]??stubs[n]??local(n),mod,mod.exports);return mod.exports}
const windows=load('services/windowsBinding.ts'), payload=load('serialPayload.ts'), recovery=load('services/ch340Recovery.ts',{'./windowsBinding':windows}),deadline=load('../../tabby-terminal/src/recording/serialDeadline.ts')
const {guardWindowsBinding,normalizeWindowsPort,pendingWindowsClose}=windows,{recoverCH340}=recovery
const sender=load('xmodemSender.ts'), receiver=load('xmodemReceiver.ts',{'./xmodemSender':sender}), ymodem=load('ymodemUpload.ts',{'./xmodemSender':sender}), ymodemReceive=load('ymodemReceive.ts',{'./xmodemSender':sender}), zmodem=load('zmodemUpload.ts',{'./xmodemSender':sender}), zmodemReceive=load('zmodemReceive.ts',{'./xmodemSender':sender,'./zmodemUpload':zmodem}), controller=load('xmodemSession.ts',{'./xmodemSender':sender,'./xmodemReceiver':receiver,'./ymodemUpload':ymodem,'./ymodemReceive':ymodemReceive,'./zmodemUpload':zmodem,'./zmodemReceive':zmodemReceive})
const {SerialSession}=load('api.ts',{'./services/windowsBinding':windows,'./serialPayload':payload,'./xmodemSession':controller})
function fake({close=()=>Promise.resolve(),open=()=>Promise.resolve(),vendor='1a86',product='7523',path='COM1',listGate}={}){const log=[];const binding=guardWindowsBinding({async list(){if(listGate)await listGate.promise;return [{path,vendorId:vendor,productId:product}]},async open(opts){log.push(['open',opts]);await open();return {isOpen:true,id:opts.path,async close(){log.push(['close']);this.isOpen=false;await close()},getId(){return this.id}}}});return {binding,log}}
function fixture(name,{openGate,closeGate,closeError,noPort,updateGate,updateError,drainGate,drainHook,writeHook}={}){MockBinding.createPort(name,{echo:false,record:true,vendorId:'1a86',productId:'7523'});const events=[],messages=[];const raw={list:()=>MockBinding.list(),async open(options){events.push('native open start');if(openGate)await openGate.promise;const port=await MockBinding.open(options);events.push('native open done');const write=port.write.bind(port);port.write=async bytes=>{await write(bytes);if(writeHook)await writeHook(bytes)};const drain=port.drain.bind(port);port.drain=async()=>{if(drainGate)await drainGate.promise;if(drainHook)await drainHook();return drain()};const update=port.update.bind(port);port.update=async opts=>{if(updateGate)await updateGate.promise;if(updateError)throw updateError;return update(opts)};const original=port.close.bind(port);port.close=async()=>{events.push('native close start');if(closeGate)await closeGate.promise;if(closeError)throw closeError;await original();events.push('native close done')};return port}};const binding=guardWindowsBinding(raw),services=new Map([[LogService,{create:()=>({info(){}})}],[NgZone,{run:cb=>cb()}],[NotificationsService,{error:msg=>messages.push(msg)}],[SerialService,{detectBinding:()=>binding,listPorts:async()=>[]}]]);const profile={options:{port:noPort?'':name,baudrate:115200,databits:8,stopbits:1,parity:'none',rtscts:false,xon:false,xoff:false,xany:false,input:{}}};const injector={get:x=>services.get(x)};return {session:()=>new SerialSession(injector,{options:{...profile.options}}),events,messages,injector,profile}}
class ConnectableComponent{static styles=[];constructor(injector){this.injector=injector;this.hostApp={platform:'Windows'};this.frontend={resetTerminalModes(){},clear(){}};this.translate={instant:x=>x};this.size={columns:80,rows:24};this.writes=[];this.notifications={error:m=>this.writes.push(m),notice:m=>this.writes.push(m)};this.zone={run:cb=>cb()};this.platform={showMessageBox:async()=>({response:0})}}getClosePreparationChildren(){return null}async canClose(){return true}get topmostParent(){return this.parent??null}async initializeSession(){this.isDisconnectedByHand=false;this.reconnectOffered=false}async trackWorkspaceConnectionInitialization(initialize){await initialize()}setSession(s){this.sub?.unsubscribe();this.session=s;this.sub=s?.destroyed$.subscribe(()=>this.onSessionDestroyed())}onSessionDestroyed(){this.setSession(null)}startSpinner(){this.spinning=true}stopSpinner(){this.spinning=false}offerReconnection(){this.reconnectOffered=true}write(m){this.writes.push(m)}async destroy(){this.frontend=undefined;await this.session?.destroy()}}
const logCore=load('../../tabby-terminal/src/recording/dailySessionLog.ts'), recordingCore=load('../../tabby-terminal/src/recording/serialRecording.ts',{'./dailySessionLog':logCore})
const identity=x=>x
const logFixtures=require('./serialTabRecordingFixture.cjs')(load,{logCore,recordingCore,deadline,Dummy,identity})
const {SerialTabComponent}=load('components/serialTab.component.ts',{'@biesbjerg/ngx-translate-extract-marker':{marker:identity},'ansi-colors':{black:{bgRed:identity,bgWhite:identity},red:identity},'@angular/core':logFixtures.angular,'tabby-core':{Platform:{Windows:'Windows'},ProfilesService,SelectorService:Dummy},'tabby-terminal':{ConnectableTerminalTabComponent:ConnectableComponent,BaseTerminalTabComponent:ConnectableComponent,...logFixtures.terminal},'./serialRecordingPanel.component':logFixtures.panel,'../api':{SerialSession,BAUD_RATES:[9600,115200]},'../serialPayload':payload,'../serialRecording':recordingCore,'../services/serial.service':{SerialService},'../services/ch340Recovery':recovery,'../services/serialDeadline':deadline,'./serialTab.component.pug':''})
function tabFixture(name,config){const f=fixture(name,config);const injector={get:s=>s===ProfilesService?{refreshConfigProxyForProfile:x=>x}:f.injector.get(s)};const tab=new SerialTabComponent(injector,{show:async()=>9600});tab.profile=f.profile;return {...f,tab}}
async function until(predicate){for(let n=0;n<100;n++){if(predicate())return;await sleep(2)}throw Error('condition not met')}
const {SOH,STX,EOT,ACK,NAK,CAN,CRC_REQUEST}=sender
test('MockBinding serial session gates ordinary TX, splits EOT prompt and releases',async()=>{
 const f=fixture('COM301'),s=f.session();await s.start();s.setReceiveHexDump(true)
 const result=s.sendXmodem(Buffer.from([0,255,13]),()=>{})
 assert.equal(s.isTransferActive,true)
 s.feedFromTerminal(Buffer.from('normal'));s.write(Buffer.from('old'));assert.equal(s.queuePayload(Buffer.from('hex')).accepted,false)
 await assert.rejects(s.updateBaudRate(9600))
 s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>s.serial.port.recording.length>=133)
 assert.equal(s.serial.port.recording[0],SOH)
 s.serial.port.emitData(Buffer.from([ACK]));await until(()=>s.serial.port.recording.length>=134)
 assert.equal(s.serial.port.recording[133],EOT)
 s.serial.port.emitData(Buffer.from([ACK,62,32]));assert.equal((await result).status,'success')
 await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),Buffer.from('> '))
 assert.deepEqual(Buffer.concat(s.receiveBytes.data),Buffer.from('> '))
 assert.equal(s.isTransferActive,false);s.feedFromTerminal(Buffer.from('x'));await until(()=>s.serial.port.recording.length===135)
 assert.equal(s.txQueuedBytes,135);assert.equal(s.rxBytes,5)
 assert.equal(s.txQueuedBytes,s.serial.port.recording.length)
 await s.destroy()
})
test('MockBinding pending drain remote cancel cannot transmit first packet',async()=>{
 const d=deferred(),f=fixture('COM302',{drainGate:d}),s=f.session();await s.start()
 const p=s.sendXmodem(Buffer.from([1]),()=>{})
 s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await sleep(10)
 s.serial.port.emitData(Buffer.from([CAN,CAN,62,32]));await until(()=>s.received.length)
 d.resolve();assert.equal((await p).status,'remote-cancelled')
 assert.equal(s.serial.port.recording.length,0);assert.deepEqual(Buffer.concat(s.received),Buffer.from('> '))
 await s.destroy()
})
test('MockBinding pending baud blocks transfer',async()=>{
 const d=deferred(),f=fixture('COM303',{updateGate:d}),s=f.session();await s.start()
 const baud=s.updateBaudRate(9600);await assert.rejects(s.sendXmodem(Buffer.from([1]),()=>{}),/not available/)
 d.resolve();await baud;await s.destroy()
})
test('MockBinding local cancel before handshake sends no bytes',async()=>{
 const f=fixture('COM304'),s=f.session();await s.start()
 const p=s.sendXmodem(Buffer.from([1]),()=>{});s.cancelXmodem()
 assert.equal((await p).status,'cancelled');assert.deepEqual(s.serial.port.recording,Buffer.alloc(0))
 await s.destroy()
})
test('MockBinding disconnected handshake exits without protocol bytes',async()=>{
 const f=fixture('COM305'),s=f.session();await s.start()
 const transfer=s.sendXmodem(Buffer.from([1]),()=>{});await s.destroy()
 assert.equal((await transfer).status,'failed');assert.equal(s.serial.port.recording.length,0)
})
test('MockBinding nonbinary serial profile rejects transfer',async()=>{
 const f=fixture('COM306');f.profile.options.xon=true;const s=f.session();await s.start()
 await assert.rejects(s.sendXmodem(Buffer.from([1]),()=>{}),/8 data bits/);await s.destroy()
})
test('UI cancelled pending file read cannot send to same session after new start',async()=>{
 const f=tabFixture('COM307'),t=f.tab;await t.initializeSession()
 const old=deferred(),next=deferred()
 t.xmodemFile={name:'old.bin',size:1,arrayBuffer:()=>old.promise}
 const a=t.startXmodem();t.cancelXmodem()
 t.xmodemFile={name:'new.bin',size:1,arrayBuffer:()=>next.promise}
 const b=t.startXmodem();old.resolve(Uint8Array.of(99).buffer);await a
 assert.equal(t.session.isTransferActive,false);assert.equal(t.xmodemBusy,true)
 t.cancelXmodem();next.resolve(Uint8Array.of(88).buffer);await b
 assert.equal(t.session.isTransferActive,false);assert.equal(t.xmodemBusy,false)
 await t.destroy()
})

test('MockBinding cancellation immediately after handshake sends only CAN',async()=>{
 const d=deferred(),f=fixture('COM308',{drainGate:d}),s=f.session();await s.start()
 const p=s.sendXmodem(Buffer.from([1]),()=>{})
 s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await sleep(10)
 s.cancelXmodem();d.resolve()
 assert.equal((await p).status,'cancelled');assert.deepEqual(s.serial.port.recording,Buffer.from([CAN,CAN]))
 await s.destroy()
})

test('actual MockBinding 110 baud delayed frame drain > response timeout does not retransmit',{timeout:18000},async()=>{
 const d=deferred();let drains=0
 const f=fixture('COM309',{drainHook:()=>++drains===2?d.promise:Promise.resolve()}),s=f.session()
 s.profile.options.baudrate=110;await s.start()
 try {
   const p=s.sendXmodem(Buffer.from([1]),()=>{})
   s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>s.serial.port.recording.length===133)
   // MockBinding's native drain is held beyond production's 10-second response timeout.
   await sleep(10200);s.serial.port.emitData(Buffer.from([ACK]));await sleep(10);d.resolve()
   await until(()=>s.serial.port.recording.length>=134)
   assert.equal(s.serial.port.recording[133],EOT)
   s.serial.port.emitData(Buffer.from([ACK]));assert.equal((await p).status,'success')
   assert.equal(s.serial.port.recording.length,134)
 } finally {d.resolve();await s.destroy()}
})

test('MockBinding local cancellation overtaken by remote CAN CAN during drain never writes to shell',async()=>{
 const d=deferred(),f=fixture('COM310',{drainGate:d}),s=f.session();await s.start()
 const p=s.sendXmodem(Buffer.from([1]),()=>{})
 s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await sleep(10)
 s.cancelXmodem()
 s.serial.port.emitData(Buffer.from([CAN,CAN,62,32]));await until(()=>s.received.length)
 d.resolve();const result=await p
 assert.equal(result.status,'remote-cancelled');assert.equal(result.requiresClose,false)
 assert.equal(s.serial.port.recording.length,0);assert.deepEqual(Buffer.concat(s.received),Buffer.from('> '))
 s.write(Buffer.from('x'));await until(()=>s.serial.port.recording.length===1)
 assert.deepEqual(s.serial.port.recording,Buffer.from('x'));await s.destroy()
})

const {mkdtemp,readFile,rm}=require('node:fs/promises')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
test('actual ingress logger preserves mixed XMODEM prefix and ordinary prompt',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'m2-rx-')), f=fixture('COM350'),s=f.session(),c=new recordingCore.SerialRecordingController()
 s.profile.name='fixture';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true,recordProtocolRx:true};s.setRecordingController(c)
 try{
  await s.start();s.serial.port.emitData(Buffer.from('before\n'));await until(()=>c.status.acceptedBytes===7)
  const transfer=s.sendXmodem(Buffer.from([1]),()=>{})
  s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>s.serial.port.recording.length===133)
  s.serial.port.emitData(Buffer.from([ACK]));await until(()=>s.serial.port.recording.length===134)
  s.serial.port.emitData(Buffer.from([ACK,62,32]));assert.equal((await transfer).status,'success')
  await until(()=>c.status.acceptedBytes===12);await s.destroy()
  const ended=await c.stop()
  assert.deepEqual(await readFile(ended.rawPath),Buffer.concat([Buffer.from('before\n'),Buffer.from([CRC_REQUEST,ACK,ACK,62,32])]))
  assert.equal((await readFile(ended.textPath,'utf8')).replace(/\[[^\]]+\] /g,''),'before\n> ')
  assert.equal(Buffer.concat(s.received).toString(),'before\n> ')
  assert.equal(Buffer.concat(s.receivedIngress.map(x=>x.data)).toString(),'before\n> ');assert.ok(s.receivedIngress.every(x=>Number.isFinite(x.receivedAt)&&x.receivedAt>0))
 }finally{await s.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
})
test('late native close RX remains raw and never reaches display',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'m2-close-')),gate=deferred(),f=fixture('COM351',{closeGate:gate}),s=f.session(),c=new recordingCore.SerialRecordingController()
 s.profile.name='fixture';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true};s.setRecordingController(c)
 try{
  await s.start();s.serial.port.emitData(Buffer.from('first'));await until(()=>c.status.acceptedBytes===5)
  const closed=s.destroy();await until(()=>f.events.includes('native close start'))
  s.serial.push(Buffer.from('tail'));await until(()=>c.status.acceptedBytes===9)
  assert.equal(Buffer.concat(s.received).toString(),'first')
  gate.resolve();await closed
  const status=await c.stop();assert.equal(await readFile(status.rawPath,'utf8'),'firsttail')
 }finally{gate.resolve();await s.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
})

// Real AppService methods + actual SerialTabComponent + real recorder;
// unrelated Angular DI, window shell and split rendering are stubs.
const closeCore=load('../../tabby-core/src/closePreparation.ts')
class SplitStub{
 constructor(children){this.children=children;for(const c of children)c.parent=this}
 getAllTabs(){return this.children}
 getClosePreparationChildren(){return this.children}
 get topmostParent(){return null}
 async canClose(){return true}
 destroy(_skip,owner){for(const c of this.children)c.destroy(false,owner)}
}
const {AppService}=load('../../tabby-core/src/services/app.service.ts',{
 '../closePreparation':closeCore,
 '@angular/core':{Injectable:()=>identity,Inject:()=>()=>{}},
 '@ng-bootstrap/ng-bootstrap':{},
 '../components/baseTab.component':{BaseTabComponent:ConnectableComponent},
 '../components/splitTab.component':{SplitTabComponent:SplitStub},
 '../components/renameTabModal.component':{},'../api/selector':{},'../api/tabRecovery':{},'../api/mainProcess':{},'../api/hostWindow':{},'../api/hostApp':{},
 './config.service':{},'./tabRecovery.service':{},'./tabs.service':{},'./selector.service':{},
})
function appFixture(tabs){
 const app=Object.create(AppService.prototype)
 const events=[]
 app.tabs=tabs;app.closedTabsStack=[];app.tabRecovery={enabled:true,saveTabs:async()=>{},getFullRecoveryToken:async()=>null}
 app.hostWindow={close:()=>events.push('window closed')}
 return {app,events}
}
test('real AppService window transaction A cannot be unfrozen by independent group close B',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'m2-owner-')),gate=deferred()
 const a=tabFixture('COM352'),b=tabFixture('COM353',{closeGate:gate})
 a.profile.name='A';b.profile.name='B';b.profile.options.recording={directory:dir,autoStart:true}
 await a.tab.initializeSession();await b.tab.initializeSession()
 b.tab.session.serial.port.emitData(Buffer.from('data'));await until(()=>b.tab.recording.status.acceptedBytes===4)
 const group=new SplitStub([a.tab,b.tab]),{app,events}=appFixture([group])
 try{
  const close=app.closeWindow();await until(()=>b.events.includes('native close start'))
  assert.equal(a.tab.recording.canStart,false)
  await app.closeTab(group,true)
  assert.equal(a.tab.recording.canStart,false)
  assert.equal(a.tab.recording.start({directory:dir},'A','COM352'),false)
  assert.deepEqual(events,[])
  gate.resolve();await close
  assert.deepEqual(events,['window closed'])
  assert.equal(b.tab.recording.status.state,'closed')
  await a.tab.finalDestroy;await b.tab.finalDestroy
 }finally{gate.resolve();await rm(dir,{recursive:true,force:true})}
})

test('Ctrl+C before XMODEM handshake cancels locally and emits zero bytes',async()=>{
 const f=fixture('COM401'),s=f.session();await s.start()
 try{
    const p=s.sendXmodem(Buffer.from([1]),()=>{})
    s.feedFromTerminal(Buffer.from([3]));s.feedFromTerminal(Buffer.from([3]))
    const outcome=await Promise.race([p,sleep(100).then(()=>null)])
    assert.equal(outcome?.status,'cancelled')
    assert.deepEqual(s.serial.port.recording,Buffer.alloc(0))
    s.feedFromTerminal(Buffer.from([3]));await until(()=>s.serial.port.recording.length===1)
    assert.deepEqual(s.serial.port.recording,Buffer.from([3]))
 }finally{s.cancelXmodem();await s.destroy()}
})
test('Ctrl+C after XMODEM handshake sends only protocol CAN, not ETX',async()=>{
 const d=deferred(),f=fixture('COM402',{drainGate:d}),s=f.session();await s.start()
 try{
    const p=s.sendXmodem(Buffer.from([1]),()=>{})
    s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await sleep(10)
    s.feedFromTerminal(Buffer.from([3]));s.feedFromTerminal(Buffer.from([3]));d.resolve()
    const outcome=await Promise.race([p,sleep(100).then(()=>null)])
    assert.equal(outcome?.status,'cancelled')
    assert.deepEqual(s.serial.port.recording,Buffer.from([CAN,CAN]))
 }finally{d.resolve();s.cancelXmodem();await s.destroy()}
})
test('Ctrl+C ordinary serial unaffected; multi-byte paste and direct write cannot cancel XMODEM',async()=>{
 const f=fixture('COM403'),s=f.session();await s.start()
 try{
    s.feedFromTerminal(Buffer.from([3]));await until(()=>s.serial.port.recording.length===1)
    assert.deepEqual(s.serial.port.recording,Buffer.from([3]))
    const p=s.sendXmodem(Buffer.from([1]),()=>{})
    s.feedFromTerminal(Buffer.from([3,0x41]));s.write(Buffer.from([3]))
    assert.equal(s.isTransferActive,true)
    s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>s.serial.port.recording.length===134)
    s.serial.port.emitData(Buffer.from([ACK]));await until(()=>s.serial.port.recording.length===135)
    s.serial.port.emitData(Buffer.from([ACK]));assert.equal((await p).status,'success')
    assert.equal(s.serial.port.recording[1],SOH);assert.equal(s.serial.port.recording[134],EOT)
 }finally{s.cancelXmodem();await s.destroy()}
})

test('MockBinding local cancel overtaken by ordinary prompt during drain never writes CAN into shell',async()=>{
 const d=deferred(),f=fixture('COM404',{drainGate:d}),s=f.session();await s.start()
 try{
    const transfer=s.sendXmodem(Buffer.from([1]),()=>{})
    s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await sleep(10)
    s.cancelXmodem()
    s.serial.port.emitData(Buffer.from('> '));await until(()=>s.received.length)
    d.resolve();const result=await transfer
    assert.equal(result.status,'cancelled')
    assert.equal(result.requiresClose,false)
    assert.deepEqual(s.serial.port.recording,Buffer.alloc(0))
    assert.equal(Buffer.concat(s.received).toString(),'> ')
    s.write(Buffer.from('x'));await until(()=>s.serial.port.recording.length===1)
    assert.deepEqual(s.serial.port.recording,Buffer.from('x'))
    // A new transfer on the same live serial stream owns its own generation.
    const next=s.sendXmodem(Buffer.from([7]),()=>{})
    s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>s.serial.port.recording.length===134)
    s.serial.port.emitData(Buffer.from([ACK]));await until(()=>s.serial.port.recording.length===135)
    s.serial.port.emitData(Buffer.from([ACK]));assert.equal((await next).status,'success')
    assert.equal(s.serial.port.recording[1],SOH);assert.equal(s.serial.port.recording[134],EOT)
 }finally{d.resolve();s.cancelXmodem();await s.destroy()}
})

// End-to-end test: production SerialSession and recorder, locked upstream
// MockBinding in place of hardware, independent Python xmodem 0.4.7 peer.
// The peer runs only against anonymous pipes; no device paths or commands.
const {spawn}=require('node:child_process')
const {createHash}=require('node:crypto')
const sha256=b=>createHash('sha256').update(b).digest('hex')
async function runXmodemPeer(s,dir,label,length,crcMode,corrupt,rx,transport,blockSize=128){
 const path=join(dir,label+'.bin'),source=Buffer.from(Array.from({length},(_,i)=>(i*33+7)%256))
 source[source.length-1]=sender.SUB
 let child,stderr='',frames=0,stxFrames=0,sohFrames=0
 const inject=b=>{const bytes=Buffer.from(b);rx.push(bytes);s.serial.port.emitData(bytes)}
 // Attach the synthetic peer below the renderer's binding guard. Exercise
 // the production guard as-is instead of monkeypatching its Proxy methods.
 transport.write=async bytes=>{
    if(!bytes.length)return
    const data=Buffer.from(bytes)
    if(data[0]===SOH || data[0]===STX){
       if(data[0]===STX)stxFrames++;else sohFrames++
       if(frames++===0 && corrupt)data[12]^=1
    }
    await new Promise((resolve,reject)=>child.stdin.write(data,e=>e?reject(e):resolve()))
 }
 try{
    const result=s.sendXmodem(source,()=>{},blockSize)
    child=spawn('python3',[join(__dirname,'pythonXmodemPeer.py'),path,String(crcMode)],{
       stdio:['pipe','pipe','pipe'],env:{...process.env,PYTHONPATH:process.env.XMODEM_PEER_PATH}
    })
    child.stdout.on('data',inject)
    child.stderr.on('data',b=>stderr+=b)
    child.stdin.on('error',()=>{}) // write callback is the product-visible error
    const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}))})
    // The independent receiver can exit early on an environment error.
    // Observe a nonzero child exit immediately rather than waiting 60s for a handshake.
    const failedExit=exited.then(({code,signal})=>{
       if(code!==0)throw new Error('Python peer exited '+code+'/'+signal+': '+stderr)
       return new Promise(()=>{})
    })
    const transfer=await Promise.race([result,failedExit])
    assert.equal(transfer.status,'success',JSON.stringify(transfer))
    assert.equal(transfer.bytesAcknowledged,length)
    child.stdin.end()
    assert.equal((await exited).code,0,stderr)
    const received=await readFile(path)
    assert.equal(received.length,Math.ceil(length/128)*128)
    assert.equal(sha256(received.subarray(0,length)),sha256(source))
    assert.ok(received.subarray(length).every(b=>b===sender.SUB))
    const full1K=blockSize===1024&&crcMode===1?Math.floor(length/1024):0
    const tail128=Math.ceil((length-full1K*1024)/128)
    assert.equal(stxFrames,full1K+(corrupt&&full1K?1:0))
    assert.equal(sohFrames,tail128+(corrupt&&!full1K?1:0))
    assert.equal(frames,full1K+tail128+(corrupt?1:0))
    // Receiver completed; this is a simulated bootloader shell prompt.
    inject(Buffer.from('=> '))
    return {frames,digest:sha256(source),...(blockSize===1024?{stxFrames,sohFrames}:{})}
 }finally{
    child?.kill()
    transport.write=undefined
 }
}
for(const recordProtocolRx of [true,false]){
 test('Independent Python peer through SerialSession, exact RX log and reconnect; protocol recording '+recordProtocolRx,
    {skip:!process.env.XMODEM_PEER_PATH,timeout:20000},async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-peer-session-')),transport={}
    const f=fixture(recordProtocolRx?'COM405':'COM406',{writeHook:bytes=>transport.write?.(bytes)})
    const c=new recordingCore.SerialRecordingController(),rx=[],ordinary=[]
    let s=null,old=null
    try{
       for(let i=0;i<2;i++){
          s=f.session()
          s.profile.name='peer-fixture';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true,recordProtocolRx}
          s.setRecordingController(c);await s.start()
          s.setReceiveHexDump(true)
          if(old){old.write(Buffer.from('stale'));assert.equal(s.serial.port.recording.length,0)}
          const prelude=Buffer.from('ready '+i+'\n');rx.push(prelude);ordinary.push(prelude)
          s.serial.port.emitData(prelude);await until(()=>s.received.length)
          const result=await runXmodemPeer(s,dir,'peer-'+i,i===0?32905:513,i===0?1:0,i===0,rx,transport)
          ordinary.push(Buffer.from('=> '));await until(()=>Buffer.concat(s.received).equals(Buffer.concat([prelude,Buffer.from('=> ')])))
          assert.deepEqual(Buffer.concat(s.receiveBytes.data),Buffer.concat([prelude,Buffer.from('=> ')]))
          console.log('PEER SERIAL',JSON.stringify({recordProtocolRx,generation:i,bytes:i===0?32905:513,...result}))
          await s.destroy();old=s
       }
       const ended=await c.stop(),expected=Buffer.concat(recordProtocolRx?rx:ordinary),plain=Buffer.concat(ordinary)
       const raw=await readFile(ended.rawPath),rendered=await readFile(ended.textPath,'utf8')
       assert.deepEqual(raw,expected)
       assert.equal(rendered.replace(/\[[^\]]+\] /g,''),plain.toString())
       assert.equal(c.protocolExcludedBytes,recordProtocolRx?0:Buffer.concat(rx).length-plain.length)
       console.log('PEER LOG',JSON.stringify({recordProtocolRx,bytes:raw.length,sha:sha256(raw),protocolExcludedBytes:c.protocolExcludedBytes}))
    }finally{await s?.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
 })
}

test('Independent Python receiver sees genuine double CAN when Ctrl+C cancels an active handshake',
  {skip:!process.env.XMODEM_PEER_PATH,timeout:15000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'winddeck-peer-cancel-')),d=deferred(),transport={}
 const f=fixture('COM407',{drainGate:d,writeHook:bytes=>transport.write?.(bytes)}),s=f.session()
 let child
 try{
    await s.start()
    transport.write=async bytes=>{
       if(bytes.length)await new Promise((resolve,reject)=>child.stdin.write(Buffer.from(bytes),e=>e?reject(e):resolve()))
    }
    const transfer=s.sendXmodem(Buffer.from([1]),()=>{})
    child=spawn('python3',[join(__dirname,'pythonXmodemPeer.py'),join(dir,'cancelled.bin'),'1'],{
       stdio:['pipe','pipe','pipe'],env:{...process.env,PYTHONPATH:process.env.XMODEM_PEER_PATH}
    })
    let handshake=false,stderr=''
    child.stderr.on('data',b=>stderr+=b)
    child.stdin.on('error',()=>{})
    const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}))})
    child.stdout.on('data',b=>{if(b.includes(CRC_REQUEST))handshake=true;s.serial.port.emitData(b)})
    await until(()=>handshake);await sleep(10)
    // The native drain remains gated, so no data frame can be committed yet.
    s.feedFromTerminal(Buffer.from([3]))
    d.resolve()
    assert.equal((await transfer).status,'cancelled')
    assert.deepEqual(s.serial.port.recording,Buffer.from([CAN,CAN]))
    assert.equal((await exited).code,1,stderr)
    assert.equal((await readFile(join(dir,'cancelled.bin'))).length,0)
 }finally{d.resolve();child?.kill();await s.destroy();await rm(dir,{recursive:true,force:true})}
})

test('Independent Python accepts opt-in mixed 1K CRC with STX retry/wrap, checksum fallback and exact RX log',
  {skip:!process.env.XMODEM_PEER_PATH,timeout:20000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'winddeck-peer-1k-')),transport={},rx=[]
 const f=fixture('COM408',{writeHook:bytes=>transport.write?.(bytes)}),s=f.session(),c=new recordingCore.SerialRecordingController()
 try{
    s.profile.name='peer-1k';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true,recordProtocolRx:true}
    s.setRecordingController(c);await s.start()
    s.setReceiveHexDump(true)
    const crc=await runXmodemPeer(s,dir,'crc-1k',263305,1,true,rx,transport,1024)
    assert.equal(crc.stxFrames,258);assert.equal(crc.sohFrames,2);assert.equal(crc.frames,260)
    await until(()=>Buffer.concat(s.received).toString()==='=> ')
    const checksum=await runXmodemPeer(s,dir,'checksum-1k',1025,0,false,rx,transport,1024)
    assert.equal(checksum.stxFrames,0);assert.equal(checksum.sohFrames,9)
    await until(()=>Buffer.concat(s.received).toString()==='=> => ')
    await until(()=>c.status.acceptedBytes===Buffer.concat(rx).length)
    await s.destroy()
    const ended=await c.stop()
    assert.deepEqual(await readFile(ended.rawPath),Buffer.concat(rx))
    assert.equal((await readFile(ended.textPath,'utf8')).replace(/\[[^\]]+\] /g,''),'=> => ')
    console.log('PEER 1K',JSON.stringify({crc,checksum,legacy128FrameCount:Math.ceil(263305/128),rawBytes:Buffer.concat(rx).length,rawSHA256:sha256(Buffer.concat(rx))}))
 }finally{await s.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
})

test('1K at a live slow baud refuses before any protocol byte; 128 remains compatible',async()=>{
 const f=fixture('COM409'),s=f.session();s.profile.options.baudrate=300;await s.start()
 try{
    await assert.rejects(s.sendXmodem(Buffer.alloc(1024),()=>{},1024),/at least 1200 baud/)
    assert.equal(s.isTransferActive,false);assert.equal(s.serial.port.recording.length,0)
    const p=s.sendXmodem(Buffer.from([1]),()=>{})
    s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>s.serial.port.recording.length===133)
    s.serial.port.emitData(Buffer.from([ACK]));await until(()=>s.serial.port.recording.length===134)
    s.serial.port.emitData(Buffer.from([ACK]));assert.equal((await p).status,'success')
 }finally{await s.destroy()}
})

test('1K local Ctrl+C during STX frame drain never sends another data frame or ETX',async()=>{
 const d=deferred();let drains=0
 const f=fixture('COM410',{drainHook:()=>++drains===2?d.promise:Promise.resolve()}),s=f.session();await s.start()
 try{
    const p=s.sendXmodem(Buffer.alloc(2048,7),()=>{},1024)
    s.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>s.serial.port.recording.length===1029)
    assert.equal(s.serial.port.recording[0],STX)
    s.feedFromTerminal(Buffer.from([3]));d.resolve()
    const r=await p;assert.equal(r.status,'cancelled');assert.equal(r.bytesAcknowledged,0)
    assert.equal(s.serial.port.recording.length,1031)
    assert.deepEqual(s.serial.port.recording.subarray(1029),Buffer.from([CAN,CAN]))
 }finally{d.resolve();s.cancelXmodem();await s.destroy()}
})

test('Serial UI defaults to 128, snapshots explicit 1K before file read, and resets selection after transfer',async()=>{
 const f=tabFixture('COM411'),t=f.tab;await t.initializeSession()
 try{
    assert.equal(t.xmodemBlockSize,128)
    const d=deferred();t.xmodemBlockSize=1024
    t.xmodemFile={name:'synthetic.bin',size:1024,arrayBuffer:()=>d.promise}
    const start=t.startXmodem()
    assert.equal(t.xmodemBusy,true)
    // The UI disables this selector, even if a stale caller changes its value
    // while the file read is pending the admitted transfer mode is unchanged.
    t.xmodemBlockSize=128
    d.resolve(new Uint8Array(1024).buffer)
    await until(()=>t.session.isTransferActive)
    t.session.serial.port.emitData(Buffer.from([CRC_REQUEST]));await until(()=>t.session.serial.port.recording.length===1029)
    assert.equal(t.session.serial.port.recording[0],STX)
    t.session.serial.port.emitData(Buffer.from([ACK]));await until(()=>t.session.serial.port.recording.length===1030)
    t.session.serial.port.emitData(Buffer.from([ACK]));await start
    assert.equal(t.xmodemStatus,'Transfer acknowledged by receiver.')
    assert.equal(t.xmodemSent,1024)
    assert.equal(t.xmodemBlockSize,128);assert.equal(t.xmodemBusy,false)
 }finally{await t.destroy()}
})

// Explicit GUI entrypoint and real create-only local finalization on the native
// host filesystem. Synthetic MockBinding only; never access a physical COM.
const localDownload=load('../../tabby-electron/src/services/localFileBrowser.ts')
const setupReceive=(t,destination,show=async()=>({response:1}))=>{
    const questions=[]
    Object.assign(t.session.profile.options,{inputMode:null,inputNewlines:null,outputMode:null,scripts:[]})
    t.platform={...t.platform,supportsLocalFileBrowser:true,
        pickLocalAtomicDestination:async()=>localDownload.prepareLocalAtomicDestination(destination),
        showMessageBox:async question=>{questions.push(question);return show(question)},
        saveLocalAtomicFile:localDownload.saveLocalAtomicFile}
    return questions
}
test('Serial receive native chooser and Cancel-default confirmation send zero bytes on Cancel',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-')),f=tabFixture('COM801'),t=f.tab
    try{
        await t.initializeSession();const s=t.session
        const destination=join(dir,'received.bin')
        const questions=setupReceive(t,destination,async()=>({response:0}))
        await t.startXmodemReceive()
        assert.equal(questions.length,1);assert.equal(questions[0].defaultId,0);assert.equal(questions[0].cancelId,0)
        assert.match(questions[0].detail,/COM801/i);assert.ok(questions[0].detail.includes((await localDownload.prepareLocalAtomicDestination(destination)).path))
        assert.equal(s.serial.port.recording.length,0);assert.equal(t.xmodemBusy,false)
        await assert.rejects(readFile(destination),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('Serial receive actual UI action exclusively receives CRC128, preserves log classes and saves padded bytes',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-')),f=tabFixture('COM802'),t=f.tab,c=new recordingCore.SerialRecordingController()
    const destination=join(dir,'received.bin')
    try{
        await t.initializeSession();const s=t.session
        s.profile.name='fixture';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true,recordProtocolRx:true};s.setRecordingController(c)
        // Explicit setup of this same existing recording controller for the live session.
        assert.equal(c.start(s.profile.options.recording,'fixture','COM802'),true)
        setupReceive(t,destination)
        const transfer=t.startXmodemReceive();await until(()=>s.serial.port.recording.length===1)
        assert.equal(s.serial.port.recording[0],CRC_REQUEST);assert.equal(s.isTransferActive,true)
        s.feedFromTerminal(Buffer.from('no TX'));s.write(Buffer.from('no TX'));assert.equal(s.queuePayload(Buffer.from('no TX')).accepted,false)
        await assert.rejects(s.updateBaudRate(9600))
        const frame=sender.makeFrame(1,Uint8Array.of(0,255,0x1a),'crc')
        s.serial.port.emitData(Buffer.from(frame));await until(()=>s.serial.port.recording.length===2)
        s.serial.port.emitData(Buffer.from([EOT,62,32]));await transfer
        assert.deepEqual(s.serial.port.recording,Buffer.from([CRC_REQUEST,ACK,ACK]))
        assert.deepEqual(await readFile(destination),Buffer.from(frame.subarray(3,131)))
        assert.equal(t.xmodemSent,128);assert.match(t.xmodemStatus,/saved.*padding/i);assert.equal(t.xmodemBusy,false)
        await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),Buffer.from('> '))
        assert.deepEqual(Buffer.concat(s.receivedIngress.map(x=>x.data)),Buffer.from('> '));assert.ok(s.receivedIngress.every(x=>Number.isFinite(x.receivedAt)&&x.receivedAt>0))
        const ended=await c.stop()
        assert.deepEqual(await readFile(ended.rawPath),Buffer.concat([Buffer.from(frame),Buffer.from([EOT,62,32])]))
        assert.equal((await readFile(ended.textPath,'utf8')).replace(/\[[^\]]+\] /g,''),'> ')
    }finally{await t.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
})
test('Receive destination race preserves existing file and reports save failure',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-')),f=tabFixture('COM803'),t=f.tab
    try{
        await t.initializeSession();const s=t.session,destination=join(dir,'received.bin')
        setupReceive(t,destination)
        const transfer=t.startXmodemReceive();await until(()=>s.serial.port.recording.length===1)
        s.serial.port.emitData(Buffer.from(sender.makeFrame(1,Uint8Array.of(9),'crc')));await until(()=>s.serial.port.recording.length===2)
        await require('node:fs/promises').writeFile(destination,'keep me')
        s.serial.port.emitData(Buffer.from([EOT]));await transfer
        assert.equal((await readFile(destination,'utf8')),'keep me')
        assert.match(t.xmodemStatus,/already exists/i)
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('Receive local cancel safely closes session, discards late payload and creates no file',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-')),f=tabFixture('COM804'),t=f.tab
    try{
        await t.initializeSession();const s=t.session,destination=join(dir,'received.bin')
        setupReceive(t,destination)
        const transfer=t.startXmodemReceive();await until(()=>s.serial.port.recording.length===1)
        const native=s.serial.port,frame=sender.makeFrame(1,Uint8Array.of(CAN,CAN,EOT),'crc')
        native.emitData(Buffer.from(frame.subarray(0,4)));await sleep(2)
        t.cancelXmodem();native.emitData(Buffer.from(frame.subarray(4)));await transfer
        await until(()=>!s.open);assert.equal(native.recording.length,1)
        assert.equal(s.received.length,0);await assert.rejects(readFile(destination),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('Receive stale confirmation cannot start on another operation or send bytes',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-')),f=tabFixture('COM805'),t=f.tab
    try{
        await t.initializeSession();const s=t.session,destination=join(dir,'received.bin'),gate=deferred()
        const questions=setupReceive(t,destination,()=>gate.promise)
        const transfer=t.startXmodemReceive();await until(()=>questions.length===1)
        t.cancelXmodem();gate.resolve({response:1});await transfer
        assert.equal(s.serial.port.recording.length,0);assert.equal(t.xmodemBusy,false)
        await assert.rejects(readFile(destination),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('Linux actual native PTY SerialTab receive from Python 1K sender finalizes binary on filesystem', {
    skip:process.platform!=='linux'||!process.env.XMODEM_PEER_PATH, timeout:20000,
},async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-native-ui-receive-'))
    const {spawn}=require('node:child_process'),{once}=require('node:events'),{createInterface}=require('node:readline')
    const {autoDetect}=require('@serialport/bindings-cpp')
    const destination=join(dir,'received.bin'),sourcePath=join(dir,'source.bin')
    const source=Buffer.from(Array.from({length:263111},(_,i)=>(i*33+7)%256))
    source[source.length-1]=0x1a
    await require('node:fs/promises').writeFile(sourcePath,source)
    const child=spawn('python3',[resolve(__dirname,'native/xmodemPeer.py'),sourcePath,'1','send'],{env:{...process.env,PYTHONPATH:process.env.XMODEM_PEER_PATH}})
    const done=once(child,'exit'),lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
    child.stderr.pipe(process.stderr)
    let t
    try{
        const path=(await lines.next()).value;assert.match(path,/^\/dev\/pts\/\d+$/)
        const f=fixture(path),injector={get:key=>key===SerialService?{detectBinding:()=>autoDetect(),listPorts:async()=>[]}:key===ProfilesService?{refreshConfigProxyForProfile:x=>x}:f.injector.get(key)}
        t=new SerialTabComponent(injector,{show:async()=>9600});t.profile=f.profile
        await t.initializeSession();assert.equal(t.session.open,true)
        const s=t.session;setupReceive(t,destination)
        child.stdin.write('GO\n')
        await t.startXmodemReceive()
        assert.match(t.xmodemStatus,/saved.*padding/i)
        const got=await readFile(destination);assert.deepEqual(got.subarray(0,source.length),source)
        assert.ok(got.subarray(source.length).every(b=>b===0x1a))
        assert.equal(got.length,Math.ceil(source.length/1024)*1024)
        assert.equal(s.txQueuedBytes,259)
        assert.match((await lines.next()).value,/^PEER 263111 /)
        await t.destroy()
        assert.equal((await done)[0],0)
    }finally{await t?.destroy();child.kill();await rm(dir,{recursive:true,force:true})}
})
test('Receive remote CAN preserves prompt and open port, creates no destination',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-')),f=tabFixture('COM806'),t=f.tab
    try{
        await t.initializeSession();const s=t.session,destination=join(dir,'received.bin')
        setupReceive(t,destination)
        const transfer=t.startXmodemReceive();await until(()=>s.serial.port.recording.length===1)
        s.serial.port.emitData(Buffer.from([CAN,CAN,62,32]));await transfer
        assert.equal(s.open,true);assert.deepEqual(s.serial.port.recording,Buffer.from([CRC_REQUEST]))
        assert.match(t.xmodemStatus,/remote-cancelled/)
        await until(()=>s.received.length);assert.deepEqual(Buffer.concat(s.received),Buffer.from('> '))
        await assert.rejects(readFile(destination),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('Receive source disconnect before EOT saves no partial local file',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-')),f=tabFixture('COM807'),t=f.tab
    try{
        await t.initializeSession();const s=t.session,destination=join(dir,'received.bin')
        setupReceive(t,destination)
        const transfer=t.startXmodemReceive();await until(()=>s.serial.port.recording.length===1)
        s.serial.port.emitData(Buffer.from(sender.makeFrame(1,Uint8Array.of(2),'crc')));await until(()=>s.serial.port.recording.length===2)
        await s.destroy();await transfer
        await assert.rejects(readFile(destination),{code:'ENOENT'})
        assert.match(t.xmodemStatus,/interrupted|failed/)
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('Receive final native ACK drain failure saves no file',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-'));let drains=0
    const f=tabFixture('COM808',{drainHook:()=>++drains===3?Promise.reject(Error('drain failed')):Promise.resolve()}),t=f.tab
    try{
        await t.initializeSession();const s=t.session,destination=join(dir,'received.bin')
        setupReceive(t,destination)
        const transfer=t.startXmodemReceive();await until(()=>s.serial.port.recording.length===1)
        s.serial.port.emitData(Buffer.from(sender.makeFrame(1,Uint8Array.of(2),'crc')));await until(()=>s.serial.port.recording.length===2)
        s.serial.port.emitData(Buffer.from([EOT]));await transfer
        await until(()=>!s.open);await assert.rejects(readFile(destination),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('Receive malformed frame and premature EOT in one native chunk quarantines binary tail, no ACK or file',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recv-')),f=tabFixture('COM809'),t=f.tab
    try{
        await t.initializeSession();const s=t.session,destination=join(dir,'received.bin')
        setupReceive(t,destination)
        const transfer=t.startXmodemReceive();await until(()=>s.serial.port.recording.length===1)
        const native=s.serial.port,frame=sender.makeFrame(1,Uint8Array.of(1,2,3),'crc')
        frame[4]^=1
        native.emitData(Buffer.concat([Buffer.from(frame),Buffer.from([EOT,0,255,SOH])]))
        await transfer;await until(()=>!s.open)
        assert.deepEqual(native.recording,Buffer.from([CRC_REQUEST]));assert.equal(s.received.length,0)
        await assert.rejects(readFile(destination),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
for (const cancelVia of ['button', 'terminal Ctrl+C']) {
    test('Receive '+cancelVia+' during final ACK drain cancels save and closes port, with no extra TX',async()=>{
        const dir=await mkdtemp(join(tmpdir(),'winddeck-final-ack-cancel-')),gate=deferred();let drains=0
        const f=tabFixture(cancelVia==='button'?'COM981':'COM982',{drainHook:()=>++drains===3?gate.promise:Promise.resolve()}),t=f.tab
        try{
            await t.initializeSession();const s=t.session,destination=join(dir,'received.bin')
            setupReceive(t,destination)
            const transfer=t.startXmodemReceive();await until(()=>s.serial.port.recording.length===1)
            const native=s.serial.port
            native.emitData(Buffer.from(sender.makeFrame(1,Uint8Array.of(2),'crc')));await until(()=>native.recording.length===2)
            native.emitData(Buffer.from([EOT]));await until(()=>drains===3)
            assert.equal(t.xmodemBusy,true);assert.equal(t.xmodemSaving,false);assert.equal(s.isTransferActive,true)
            if(cancelVia==='button')t.cancelXmodem();else s.feedFromTerminal(Buffer.from([3]))
            s.feedFromTerminal(Buffer.from('unexpected input'));s.write(Buffer.from('unexpected write'))
            assert.equal(s.queuePayload(Buffer.from('unexpected payload')).accepted,false)
            native.emitData(Buffer.from([SOH,1,3,0xff,0x80]));await sleep(2)
            assert.equal(s.received.length,0,'late binary must remain quarantined')
            gate.resolve();await transfer
            await until(()=>!s.open)
            assert.deepEqual(native.recording,Buffer.from([CRC_REQUEST,ACK,ACK]))
            await assert.rejects(readFile(destination),{code:'ENOENT'})
            assert.doesNotMatch(t.xmodemStatus,/Received file saved/)
            assert.equal(t.xmodemBusy,false)
        }finally{gate.resolve();await t.destroy();await rm(dir,{recursive:true,force:true})}
    })
}

// Explicit YMODEM upload shares the existing session's one transfer controller.
const rawYmodem = s => Object.assign(s.profile.options,{inputMode:null,inputNewlines:null,outputMode:null,scripts:[]})
const setupYmodem = (t, file, show=async()=>({response:1})) => {
    rawYmodem(t.session)
    t.hasFocus=true;t.alternateScreenActive=false;t.inputSafetyGeneration=0;t.blurred$=new Subject()
    t.xmodemFile=file
    const questions=[]
    t.platform={...t.platform,showMessageBox:async question=>{questions.push(question);return show(question)}}
    return questions
}
const yFile = (name, source) => ({ name, size: source.length, arrayBuffer:async()=>Uint8Array.from(source).buffer })
test('YMODEM pending reservation keeps RX ordinary and excludes competing TX, XMODEM and baud',async()=>{
    const f=fixture('COM990'),s=f.session();await s.start();rawYmodem(s)
    try{
        const native=s.serial.port,lease=s.reserveYmodemUpload('source.bin',1)
        assert.equal(lease.isCurrent(),true);assert.equal(s.isTransferActive,false);assert.equal(s.ordinaryInputAvailable,false)
        s.feedFromTerminal(Buffer.from('unexpected'));s.write(Buffer.from('unexpected'));assert.equal(s.queuePayload(Buffer.from('unexpected')).accepted,false)
        await assert.rejects(s.sendXmodem(Buffer.of(1),()=>{}),/not available/);await assert.rejects(s.receiveXmodem('crc',()=>{}),/not available/);await assert.rejects(s.updateBaudRate(9600));assert.throws(()=>s.reserveYmodemUpload('next.bin',1))
        const ordinary=Buffer.from([CRC_REQUEST,SOH,ACK,67]);native.emitData(ordinary);await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),ordinary);assert.equal(native.recording.length,0)
        s.feedFromTerminal(Buffer.of(3));assert.equal(lease.isCurrent(),false);assert.equal(s.ordinaryInputAvailable,true)
        const next=s.reserveYmodemUpload('next.bin',1);lease.release();assert.equal(next.isCurrent(),true);await assert.rejects(lease.send(Buffer.of(1),()=>{}),/preparation changed/)
        next.release();s.feedFromTerminal(Buffer.from('intentional'));await until(()=>native.recording.length===11);assert.deepEqual(native.recording,Buffer.from('intentional'))
    }finally{await s.destroy()}
})
test('YMODEM default-Cancel native-confirmation payload identifies exact snapshot and live endpoint, never sends',async()=>{
    const f=tabFixture('COM991'),t=f.tab;await t.initializeSession()
    try{
        const source=Buffer.from([1,2,0x1a]),s=t.session,native=s.serial.port,hash=require('node:crypto').createHash('sha256').update(source).digest('hex')
        const questions=setupYmodem(t,yFile('source.bin',source),async q=>{
            assert.equal(q.defaultId,0);assert.equal(q.cancelId,0);assert.deepEqual(q.buttons,['Cancel','Upload']);assert.match(q.detail,/COM991 at 115200 baud/);assert.match(q.detail,/Upload file: source\.bin \(3 bytes\)/);assert.ok(q.detail.includes(hash))
            s.feedFromTerminal(Buffer.from('unexpected'));assert.equal(s.queuePayload(Buffer.from('unexpected')).accepted,false)
            native.emitData(Buffer.of(CRC_REQUEST));await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),Buffer.of(CRC_REQUEST));return {response:0}
        })
        await t.startYmodemUpload();assert.equal(questions.length,1);assert.equal(native.recording.length,0);assert.equal(t.xmodemBusy,false);assert.equal(s.ordinaryInputAvailable,true)
        assert.match(t.xmodemStatus,/cancelled; no bytes sent/)
    }finally{await t.destroy()}
})
test('YMODEM cancelled pending snapshot and stale file never become a new transfer',async()=>{
    const f=tabFixture('COM992'),t=f.tab;await t.initializeSession()
    try{
        const s=t.session,native=s.serial.port,old=deferred(),file={name:'old.bin',size:1,arrayBuffer:()=>old.promise},questions=setupYmodem(t,file)
        const pending=t.startYmodemUpload();assert.equal(s.ordinaryInputAvailable,false);t.cancelXmodem();assert.equal(s.ordinaryInputAvailable,true)
        t.xmodemFile=yFile('new.bin',Buffer.of(9));old.resolve(Uint8Array.of(1).buffer);await pending
        assert.equal(questions.length,0);assert.equal(native.recording.length,0);assert.equal(t.xmodemBusy,false)
    }finally{await t.destroy()}
})
test('YMODEM pending confirm cannot arm after away/back pane switch; no destination change/TX',async()=>{
    const f=tabFixture('COM993'),t=f.tab;await t.initializeSession()
    try{
        const s=t.session,native=s.serial.port,confirm=deferred(),questions=setupYmodem(t,yFile('source.bin',Buffer.of(1)),()=>confirm.promise)
        const transfer=t.startYmodemUpload();await until(()=>questions.length===1)
        t.hasFocus=false;t.blurred$.next();t.hasFocus=true;assert.equal(s.ordinaryInputAvailable,true)
        confirm.resolve({response:1});await transfer;assert.equal(native.recording.length,0);assert.equal(t.xmodemBusy,false)
    }finally{await t.destroy()}
})
test('YMODEM active cancel during native metadata drain quarantines late protocol bytes and closes, no extra TX',async()=>{
    const gate=deferred();let drains=0
    const f=tabFixture('COM994',{drainHook:()=>++drains===2?gate.promise:Promise.resolve()}),t=f.tab; await t.initializeSession()
    try{
        const s=t.session,native=s.serial.port;setupYmodem(t,yFile('source.bin',Buffer.of(1,0x1a)))
        const transfer=t.startYmodemUpload();await until(()=>s.isTransferActive);native.emitData(Buffer.of(CRC_REQUEST));await until(()=>drains===2)
        assert.equal(native.recording.length,133);t.cancelXmodem();native.emitData(Buffer.of(ACK,CRC_REQUEST,SOH,0xff,0x80));s.feedFromTerminal(Buffer.from('unexpected'));assert.equal(s.queuePayload(Buffer.from('unexpected')).accepted,false)
        await sleep(5);assert.equal(s.received.length,0);assert.equal(s.receivedIngress.length,0);gate.resolve();await transfer;await until(()=>!s.open);assert.equal(native.recording.length,133);assert.doesNotMatch(t.xmodemStatus,/acknowledged by receiver/)
    }finally{gate.resolve();await t.destroy()}
})
test('YMODEM current snapshot cannot be substituted after native file confirmation',async()=>{
    const f=tabFixture('COM995'),t=f.tab;await t.initializeSession()
    try{
        const s=t.session,native=s.serial.port,confirm=deferred(),questions=setupYmodem(t,yFile('source.bin',Buffer.of(1)),()=>confirm.promise)
        const transfer=t.startYmodemUpload();await until(()=>questions.length===1);t.xmodemFile=yFile('source.bin',Buffer.of(2));confirm.resolve({response:1});await transfer;assert.equal(native.recording.length,0);assert.equal(s.ordinaryInputAvailable,true)
    }finally{await t.destroy()}
})
for (const [peerName,peerPath,env] of [['Python','ymodemPeer.py','YMODEM_PEER_PATH'],['GNU rb via counted transparent relay','ymodemLrzszPeer.py','LRZSZ_RB']]) {
 test('Linux actual native PTY SerialTab YMODEM CRC upload to independent '+peerName+' receiver', {skip:process.platform!=='linux'||!process.env[env],timeout:30000},async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-ymodem-native-tab-'))
    const {once}=require('node:events'),{createInterface}=require('node:readline'),{autoDetect}=require('@serialport/bindings-cpp')
    const source=Buffer.from(Array.from({length:263111},(_,i)=>(i*31+7)%256));source[source.length-1]=0x1a
    const child=spawn('python3',[resolve(__dirname,'native',peerPath),dir,'2'],{env:{...process.env,...env==='YMODEM_PEER_PATH'?{PYTHONPATH:process.env[env]}:{}}})
    const done=once(child,'exit'),lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();child.stderr.pipe(process.stderr)
    let t
    try{
        const path=(await lines.next()).value;assert.match(path,/^\/dev\/pts\/\d+$/)
        const f=fixture(path),injector={get:key=>key===SerialService?{detectBinding:()=>autoDetect(),listPorts:async()=>[]}:key===ProfilesService?{refreshConfigProxyForProfile:x=>x}:f.injector.get(key)}
        t=new SerialTabComponent(injector,{show:async()=>9600});t.profile=f.profile;await t.initializeSession();assert.equal(t.session.open,true)
        const s=t.session,questions=setupYmodem(t,yFile('synthetic.bin',source)),transfer=t.startYmodemUpload()
        await until(()=>s.isTransferActive);assert.equal(s.txQueuedBytes,0);child.stdin.write('go\n');await transfer
        assert.equal(questions.length,1);assert.match(t.xmodemStatus,/YMODEM upload acknowledged by receiver/);assert.equal(t.xmodemSent,source.length);assert.equal(s.txQueuedBytes,264755);assert.equal(s.rxBytes,270)
        const peer=JSON.parse((await lines.next()).value);assert.equal(peer.ok,true);assert.deepEqual(peer.files,['synthetic.bin']);assert.deepEqual(await readFile(join(dir,'synthetic.bin')),source);if(env==='LRZSZ_RB'){assert.equal(peer.rbEmittedBytes,270);assert.ok(peer.lastRbBytes.endsWith('06'))}
        assert.equal(s.ordinaryInputAvailable,true);await t.destroy();assert.equal((await done)[0],0)
    }finally{await t?.destroy();child.kill();await rm(dir,{recursive:true,force:true})}
})
}

test('YMODEM pending ordinary RX and active protocol RX preserve exact RAW/text class and trailing prompt',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-ymodem-log-')),f=tabFixture('COM996'),t=f.tab,c=new recordingCore.SerialRecordingController(),confirm=deferred()
    try{
        await t.initializeSession();const s=t.session,native=s.serial.port,questions=setupYmodem(t,yFile('source.bin',Buffer.of(1,0x1a)),()=>confirm.promise)
        s.profile.name='fixture';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true,recordProtocolRx:true};s.setRecordingController(c)
        assert.equal(c.start(s.profile.options.recording,'fixture','COM996'),true)
        const transfer=t.startYmodemUpload();await until(()=>questions.length===1)
        native.emitData(Buffer.from('before\nC'));await until(()=>c.status.acceptedBytes===8);confirm.resolve({response:1});await until(()=>s.isTransferActive)
        native.emitData(Buffer.of(CRC_REQUEST));await until(()=>native.recording.length===133)
        native.emitData(Buffer.of(ACK,CRC_REQUEST));await until(()=>native.recording.length===266)
        native.emitData(Buffer.of(ACK));await until(()=>native.recording.length===267)
        native.emitData(Buffer.of(NAK));await until(()=>native.recording.length===268)
        native.emitData(Buffer.of(ACK,CRC_REQUEST));await until(()=>native.recording.length===401)
        native.emitData(Buffer.of(ACK,62,32));await transfer;assert.match(t.xmodemStatus,/acknowledged by receiver/)
        await until(()=>c.status.acceptedBytes===18)
        const ended=await c.stop();assert.deepEqual(await readFile(ended.rawPath),Buffer.concat([Buffer.from('before\nC'),Buffer.of(CRC_REQUEST,ACK,CRC_REQUEST,ACK,NAK,ACK,CRC_REQUEST,ACK,62,32)]))
        assert.equal((await readFile(ended.textPath,'utf8')).replace(/\[[^\]]+\] /g,''),'before\nC> ')
        assert.deepEqual(Buffer.concat(s.received),Buffer.from('before\nC> '));assert.equal(t.xmodemSent,2)
    }finally{confirm.resolve({response:0});await t.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
})

test('YMODEM sends the private hashed snapshot, not a caller-retained mutable ArrayBuffer',async()=>{
    const f=tabFixture('COM997'),t=f.tab;await t.initializeSession()
    try{
        const s=t.session,native=s.serial.port,confirm=deferred(),external=Uint8Array.of(7,8,0x1a),original=Buffer.from(external)
        const questions=setupYmodem(t,{name:'payload.bin',size:external.length,arrayBuffer:async()=>external.buffer},()=>confirm.promise)
        const transfer=t.startYmodemUpload();await until(()=>questions.length===1)
        assert.ok(questions[0].detail.includes(require('node:crypto').createHash('sha256').update(original).digest('hex')))
        external.fill(99);confirm.resolve({response:1});await until(()=>s.isTransferActive)
        native.emitData(Buffer.of(CRC_REQUEST));await until(()=>native.recording.length===133)
        native.emitData(Buffer.of(ACK,CRC_REQUEST));await until(()=>native.recording.length===266)
        assert.deepEqual(native.recording.subarray(136,136+original.length),original)
        native.emitData(Buffer.of(ACK));await until(()=>native.recording.length===267);native.emitData(Buffer.of(ACK,CRC_REQUEST));await until(()=>native.recording.length===400)
        native.emitData(Buffer.of(ACK));await transfer;assert.match(t.xmodemStatus,/acknowledged by receiver/)
        assert.deepEqual([...external],[99,99,99],'Sender must not overwrite a caller-owned buffer')
    }finally{await t.destroy()}
})
test('YMODEM invalid path/name or oversized selection refuses before reading/confirming or TX',async()=>{
    const f=tabFixture('COM998'),t=f.tab;await t.initializeSession()
    try{
        const s=t.session,native=s.serial.port
        for(const [name,size] of [['../bad.bin',1],['CON',1],['big.bin',64*1024*1024+1]]){
            let reads=0;const questions=setupYmodem(t,{name,size,arrayBuffer:async()=>{reads++;return new ArrayBuffer(1)}})
            await t.startYmodemUpload();assert.equal(reads,0);assert.equal(questions.length,0);assert.equal(native.recording.length,0);assert.equal(s.ordinaryInputAvailable,true)
            assert.match(t.xmodemStatus,/Unsafe or unsupported|Unsupported file size/)
        }
    }finally{await t.destroy()}
})
test('YMODEM confirmation after emergency Disconnect cannot arm on a replacement serial session',async()=>{
    const f=tabFixture('COM999'),t=f.tab;await t.initializeSession()
    try{
        const original=t.session,oldNative=original.serial.port,confirm=deferred(),questions=setupYmodem(t,yFile('source.bin',Buffer.of(1)),()=>confirm.promise)
        const transfer=t.startYmodemUpload();await until(()=>questions.length===1);await t.disconnect();await t.reconnect()
        const replacement=t.session;assert.notEqual(original,replacement);assert.equal(replacement.open,true)
        confirm.resolve({response:1});await transfer;assert.equal(oldNative.recording.length,0);assert.equal(replacement.serial.port.recording.length,0);assert.equal(t.xmodemBusy,false)
    }finally{await t.destroy()}
})

for(const via of ['button','terminal Ctrl+C']) {
    test('YMODEM '+via+' after final ACK while native drain held revokes transfer and quarantines late RX',async()=>{
        const gate=deferred();let drains=0
        const f=tabFixture(via==='button'?'COM1000':'COM1001',{drainHook:()=>++drains===5?gate.promise:Promise.resolve()}),t=f.tab
        try{
            await t.initializeSession();const s=t.session,native=s.serial.port;setupYmodem(t,yFile('source.bin',Buffer.of(1,0x1a)))
            const transfer=t.startYmodemUpload();await until(()=>s.isTransferActive);native.emitData(Buffer.of(CRC_REQUEST));await until(()=>native.recording.length===133)
            native.emitData(Buffer.of(ACK,CRC_REQUEST));await until(()=>native.recording.length===266)
            native.emitData(Buffer.of(ACK));await until(()=>native.recording.length===267)
            native.emitData(Buffer.of(ACK,CRC_REQUEST));await until(()=>drains===5)
            native.emitData(Buffer.of(ACK));await until(()=>s.rxBytes===7);assert.equal(s.isTransferActive,true)
            if(via==='button')t.cancelXmodem();else s.feedFromTerminal(Buffer.of(3))
            native.emitData(Buffer.of(SOH,0xff,0x80,62,32));s.feedFromTerminal(Buffer.from('unexpected'));assert.equal(s.queuePayload(Buffer.from('unexpected')).accepted,false)
            await until(()=>s.rxBytes===12);assert.equal(s.received.length,0);gate.resolve();await transfer;await until(()=>!s.open)
            assert.equal(native.recording.length,400);assert.doesNotMatch(t.xmodemStatus,/acknowledged by receiver/)
        }finally{gate.resolve();await t.destroy()}
    })
}

// Explicit single-file YMODEM download: actual SerialTab, actual MockBinding
// or an owned Linux PTY, and the existing create-only local atomic save.
const setupYReceive=(t,destination,show=async()=>({response:1}))=>{
    const questions=setupReceive(t,destination,show)
    t.hasFocus=true;t.alternateScreenActive=false;t.inputSafetyGeneration=0;t.blurred$=new Subject()
    return questions
}
const yReceiveHeader=(name,size)=>{const b=Buffer.alloc(128);b.write(name+'\0'+size+' 0 0 0');return Buffer.from(sender.makeFrame(0,b,'crc',128))}
const yReceiveEnd=()=>Buffer.from(sender.makeFrame(0,Buffer.alloc(128),'crc',128))
async function driveYReceive(native,contents,{beforeTrailer=async()=>{},trailer=yReceiveEnd(),waitFinal=true}={}){
    const frames=[yReceiveHeader('remote.bin',contents.length)]
    const controls=[CRC_REQUEST]
    await until(()=>native.recording.length===controls.length)
    native.emitData(frames[0]);controls.push(ACK,CRC_REQUEST);await until(()=>native.recording.length===controls.length)
    for(let offset=0,seq=1;offset<contents.length;seq++){
        const size=contents.length-offset>=1024?1024:128
        const f=Buffer.from(sender.makeFrame(seq,contents.subarray(offset,offset+size),'crc',size));frames.push(f)
        native.emitData(f);controls.push(ACK);await until(()=>native.recording.length===controls.length);offset+=size
    }
    frames.push(Buffer.of(EOT));native.emitData(Buffer.of(EOT));controls.push(NAK);await until(()=>native.recording.length===controls.length)
    frames.push(Buffer.of(EOT));native.emitData(Buffer.of(EOT));controls.push(ACK,CRC_REQUEST);await until(()=>native.recording.length===controls.length)
    await beforeTrailer();frames.push(trailer);native.emitData(trailer)
    if(waitFinal){controls.push(ACK);await until(()=>native.recording.length===controls.length);assert.deepEqual(native.recording,Buffer.from(controls))}
    return {frames,controls}
}
test('YMODEM receive preparation is inert, RX ordinary and TX/baud/sibling transfer blocked',async()=>{
    const f=fixture('COM1100'),s=f.session();await s.start();rawYmodem(s)
    try{
        const native=s.serial.port,lease=s.reserveYmodemReceive();assert.equal(s.ordinaryInputAvailable,false);assert.equal(s.isTransferActive,false)
        s.write(Buffer.from('unexpected'));s.feedFromTerminal(Buffer.from('unexpected'));assert.equal(s.queuePayload(Buffer.of(1)).accepted,false)
        await assert.rejects(s.updateBaudRate(9600));await assert.rejects(s.receiveXmodem('crc',()=>{}),/not available/)
        assert.throws(()=>s.reserveYmodemUpload('a.bin',1));assert.throws(()=>s.reserveYmodemReceive())
        const unarmed=Buffer.from([CRC_REQUEST,SOH,CAN,CAN,EOT]);native.emitData(unarmed);await until(()=>s.received.length>0)
        assert.deepEqual(Buffer.concat(s.received),unarmed);assert.equal(native.recording.length,0)
        s.feedFromTerminal(Buffer.of(3));assert.equal(lease.isCurrent(),false);assert.equal(s.ordinaryInputAvailable,true)
        const next=s.reserveYmodemReceive();lease.release();assert.equal(next.isCurrent(),true);await assert.rejects(lease.receive(()=>{}),/preparation changed/)
        next.release();s.feedFromTerminal(Buffer.from('intentional'));await until(()=>native.recording.length===11);assert.deepEqual(native.recording,Buffer.from('intentional'))
    }finally{await s.destroy()}
})
test('YMODEM receive actual chooser and confirmation default Cancel, canonical destination and no TX',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-y-recv-cancel-')),f=tabFixture('COM1101'),t=f.tab,destination=join(dir,'chosen.bin')
    try{
        await t.initializeSession();const s=t.session,native=s.serial.port
        const questions=setupYReceive(t,destination,async q=>{
            assert.deepEqual(q.buttons,['Cancel','Receive']);assert.equal(q.defaultId,0);assert.equal(q.cancelId,0);assert.match(q.detail,/COM1101 at 115200 baud/)
            assert.ok(q.detail.includes((await localDownload.prepareLocalAtomicDestination(destination)).path));assert.match(q.detail,/exact declared length/);assert.match(q.detail,/remote filename is not used as a local path/);assert.match(q.detail,/never overwritten/)
            assert.equal(s.ordinaryInputAvailable,false);native.emitData(Buffer.from('ordinary C'));await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),Buffer.from('ordinary C'))
            s.feedFromTerminal(Buffer.from('unexpected'));return {response:0}
        })
        await t.startYmodemReceive();assert.equal(questions.length,1);assert.equal(native.recording.length,0);assert.equal(s.ordinaryInputAvailable,true);assert.equal(t.xmodemBusy,false)
        await assert.rejects(readFile(destination),{code:'ENOENT'})
        const cancelled=setupYReceive(t,destination);t.platform.pickLocalAtomicDestination=async()=>null;await t.startYmodemReceive();assert.equal(cancelled.length,0);assert.equal(native.recording.length,0)
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('YMODEM receive stale chooser, away-and-back, safety epoch and mutable port profile cannot arm',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-y-recv-stale-'))
    try{
        for(const [i,mode] of ['chooser','focus','safety','profile'].entries()){
            const f=tabFixture('COM'+(1102+i)),t=f.tab,destination=join(dir,'chosen-'+i+'.bin');await t.initializeSession()
            const s=t.session,native=s.serial.port,gate=deferred()
            try{
                const questions=setupYReceive(t,destination,()=>gate.promise)
                if(mode==='chooser')t.platform.pickLocalAtomicDestination=()=>gate.promise
                const p=t.startYmodemReceive()
                if(mode==='chooser'){
                    assert.equal(s.ordinaryInputAvailable,false);t.cancelXmodem();gate.resolve(await localDownload.prepareLocalAtomicDestination(destination))
                }else{
                    await until(()=>questions.length===1)
                    if(mode==='focus'){t.hasFocus=false;t.blurred$.next();t.hasFocus=true}
                    if(mode==='safety')t.inputSafetyGeneration++
                    if(mode==='profile')s.profile.options.port='different-profile-port'
                    gate.resolve({response:1})
                }
                await p;assert.equal(native.recording.length,0);assert.equal(s.ordinaryInputAvailable,true);assert.equal(t.xmodemBusy,false);await assert.rejects(readFile(destination),{code:'ENOENT'})
            }finally{gate.resolve({response:0});await t.destroy()}
        }
    }finally{await rm(dir,{recursive:true,force:true})}
})
test('YMODEM receive explicit real save exact declared bytes; ordinary and protocol RX/log classes preserved',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-y-recv-')),f=tabFixture('COM1106'),t=f.tab,c=new recordingCore.SerialRecordingController(),confirm=deferred(),destination=join(dir,'selected.bin')
    try{
        await t.initializeSession();const s=t.session,native=s.serial.port,questions=setupYReceive(t,destination,()=>confirm.promise)
        s.profile.name='fixture';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true,recordProtocolRx:true};s.setRecordingController(c);assert.equal(c.start(s.profile.options.recording,'fixture','COM1106'),true)
        const transfer=t.startYmodemReceive();await until(()=>questions.length===1);native.emitData(Buffer.from('before\nC'));await until(()=>c.status.acceptedBytes===8);confirm.resolve({response:1})
        await until(()=>native.recording.length===1);assert.equal(s.isTransferActive,true);s.feedFromTerminal(Buffer.from('unexpected'));assert.equal(s.queuePayload(Buffer.of(42)).accepted,false)
        const contents=Buffer.from([0,CAN,EOT,0xff,0x1a]);const {frames}=await driveYReceive(native,contents)
        await transfer;assert.deepEqual(await readFile(destination),contents);await assert.rejects(readFile(join(dir,'remote.bin')),{code:'ENOENT'})
        assert.match(t.xmodemStatus,/file saved.*Exact declared byte count/);assert.equal(t.xmodemSent,contents.length);assert.equal(t.xmodemTotal,contents.length);assert.equal(t.xmodemBusy,false);assert.equal(s.ordinaryInputAvailable,true)
        native.emitData(Buffer.from('> '));await until(()=>Buffer.concat(s.received).toString()==='before\nC> ')
        const ended=await c.stop();assert.deepEqual(await readFile(ended.rawPath),Buffer.concat([Buffer.from('before\nC'),...frames,Buffer.from('> ')]))
        assert.equal((await readFile(ended.textPath,'utf8')).replace(/\[[^\]]+\] /g,''),'before\nC> ');assert.deepEqual(Buffer.concat(s.receivedIngress.map(x=>x.data)),Buffer.from('before\nC> '))
        s.feedFromTerminal(Buffer.from('intentional'));await until(()=>native.recording.length===19);assert.deepEqual(native.recording.subarray(8),Buffer.from('intentional'))
    }finally{confirm.resolve({response:0});await t.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
})
test('YMODEM destination race is create-only: existing path preserved, no staging residue',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-y-recv-race-')),f=tabFixture('COM1107'),t=f.tab,destination=join(dir,'selected.bin')
    try{
        await t.initializeSession();const s=t.session,native=s.serial.port;setupYReceive(t,destination)
        const transfer=t.startYmodemReceive()
        await driveYReceive(native,Buffer.of(1,2),{beforeTrailer:()=>require('node:fs/promises').writeFile(destination,'keep me')})
        await transfer;assert.equal(await readFile(destination,'utf8'),'keep me');assert.match(t.xmodemStatus,/already exists/i)
        assert.deepEqual(await require('node:fs/promises').readdir(dir),['selected.bin'])
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
test('YMODEM receive pending confirmation cannot arm on replacement session after emergency Disconnect',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-y-recv-reconnect-')),f=tabFixture('COM1108'),t=f.tab,destination=join(dir,'selected.bin')
    try{
        await t.initializeSession();const old=t.session,oldNative=old.serial.port,gate=deferred(),questions=setupYReceive(t,destination,()=>gate.promise)
        const p=t.startYmodemReceive();await until(()=>questions.length===1);await t.disconnect();await t.reconnect();const replacement=t.session;assert.notEqual(old,replacement);assert.equal(replacement.open,true)
        gate.resolve({response:1});await p;assert.equal(oldNative.recording.length,0);assert.equal(replacement.serial.port.recording.length,0);await assert.rejects(readFile(destination),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})
for(const [i,via] of ['button','terminal Ctrl+C'].entries()){
    test('YMODEM receive '+via+' while final ACK drain held revokes save and quarantines late bytes',async()=>{
        const dir=await mkdtemp(join(tmpdir(),'winddeck-y-recv-final-cancel-')),gate=deferred();let drains=0
        const f=tabFixture('COM'+(1109+i),{drainHook:()=>++drains===7?gate.promise:Promise.resolve()}),t=f.tab,destination=join(dir,'selected.bin')
        try{
            await t.initializeSession();const s=t.session,native=s.serial.port;setupYReceive(t,destination)
            const p=t.startYmodemReceive();await driveYReceive(native,Buffer.of(1,0x1a));await until(()=>drains===7);assert.equal(s.isTransferActive,true)
            if(via==='button')t.cancelXmodem();else s.feedFromTerminal(Buffer.of(3))
            native.emitData(Buffer.of(SOH,0xff,0x80,EOT,CAN,CAN));s.feedFromTerminal(Buffer.from('unexpected'));assert.equal(s.queuePayload(Buffer.of(1)).accepted,false)
            await sleep(10);assert.equal(s.received.length,0);assert.equal(s.receivedIngress.length,0);gate.resolve();await p;await until(()=>!s.open)
            assert.deepEqual(native.recording,Buffer.from([CRC_REQUEST,ACK,CRC_REQUEST,ACK,NAK,ACK,CRC_REQUEST,ACK]));await assert.rejects(readFile(destination),{code:'ENOENT'});assert.doesNotMatch(t.xmodemStatus,/file saved/)
        }finally{gate.resolve();await t.destroy();await rm(dir,{recursive:true,force:true})}
    })
}
test('YMODEM receive refuses a second file after full first-file data, never saves local partial batch',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-y-recv-batch-')),f=tabFixture('COM1111'),t=f.tab,destination=join(dir,'selected.bin')
    try{
        await t.initializeSession();const s=t.session,native=s.serial.port;setupYReceive(t,destination)
        const p=t.startYmodemReceive();const {controls}=await driveYReceive(native,Buffer.of(1,0x1a),{trailer:yReceiveHeader('another.bin',2),waitFinal:false})
        await p;await until(()=>!s.open);assert.deepEqual(native.recording,Buffer.from(controls));await assert.rejects(readFile(destination),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})

for(const [mode,size] of [['normal',263111],['corrupt-data-once',1025],['drop-data-ack',1025],['drop-metadata-ack-c',1025]]){
    test('Linux actual native PTY SerialTab YMODEM receive from independent GNU sb: '+mode, {skip:process.platform!=='linux'||!process.env.LRZSZ_SB,timeout:40000},async()=>{
        const dir=await mkdtemp(join(tmpdir(),'winddeck-native-ymodem-receive-'))
        const {once}=require('node:events'),{createInterface}=require('node:readline'),{autoDetect}=require('@serialport/bindings-cpp'),crypto=require('node:crypto')
        const source=Buffer.from(Array.from({length:size},(_,i)=>(i*31+7)%256));source[source.length-1]=0x1a
        await require('node:fs/promises').writeFile(join(dir,'remote.bin'),source)
        const destination=join(dir,'selected.bin'),child=spawn('python3',[resolve(__dirname,'native/ymodemLrzszSenderPeer.py'),dir,mode],{env:process.env})
        const done=once(child,'exit'),lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();child.stderr.pipe(process.stderr);let t
        try{
            const path=(await lines.next()).value;assert.match(path,/^\/dev\/pts\/\d+$/)
            const f=fixture(path),injector={get:key=>key===SerialService?{detectBinding:()=>autoDetect(),listPorts:async()=>[]}:key===ProfilesService?{refreshConfigProxyForProfile:x=>x}:f.injector.get(key)}
            t=new SerialTabComponent(injector,{show:async()=>9600});t.profile=f.profile;await t.initializeSession();assert.equal(t.session.open,true)
            const s=t.session,questions=setupYReceive(t,destination),transfer=t.startYmodemReceive()
            await until(()=>s.isTransferActive);child.stdin.write('go\n');await transfer
            assert.equal(questions.length,1);assert.match(t.xmodemStatus,/YMODEM received file saved/);assert.equal(t.xmodemSent,size);assert.equal(t.xmodemTotal,size);assert.deepEqual(await readFile(destination),source)
            const evidence=JSON.parse((await lines.next()).value);assert.equal(evidence.ok,true);assert.equal(evidence.fault,mode);assert.equal(evidence.faultInjected,mode!=='normal')
            assert.equal(evidence.sourceSHA256,crypto.createHash('sha256').update(source).digest('hex'));assert.equal(s.txQueuedBytes,Buffer.from(evidence.controls,'hex').length);assert.equal(s.rxBytes,evidence.forwardedBytes);assert.equal(s.ordinaryInputAvailable,true)
            await t.destroy();assert.equal((await done)[0],0)
        }finally{await t?.destroy();child.kill();await rm(dir,{recursive:true,force:true})}
    })
}

test('YMODEM destination parent identity or junction substitution rejects save safely',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'wd-y-recv-parent-race-')),fs=require('node:fs/promises')
    try{
        for(const [i,kind] of ['new-directory','junction'].entries()){
            const parent=join(dir,'selected-'+i),oldParent=join(dir,'former-'+i),other=join(dir,'unrelated-'+i)
            await fs.mkdir(parent);await fs.mkdir(other);await fs.writeFile(join(other,'selected.bin'),'keep unrelated')
            const f=tabFixture('COM'+(1112+i)),t=f.tab,destination=join(parent,'selected.bin')
            try{
                await t.initializeSession();const s=t.session,native=s.serial.port;setupYReceive(t,destination)
                const p=t.startYmodemReceive()
                await driveYReceive(native,Buffer.of(7,8),{beforeTrailer:async()=>{
                    await fs.rename(parent,oldParent)
                    if(kind==='junction')await fs.symlink(other,parent,process.platform==='win32'?'junction':'dir')
                    else await fs.mkdir(parent)
                }})
                await p;assert.match(t.xmodemStatus,/Local directory changed/i)
                assert.equal(await readFile(join(other,'selected.bin'),'utf8'),'keep unrelated')
                assert.deepEqual(await fs.readdir(oldParent),[])
                if(kind==='new-directory')assert.deepEqual(await fs.readdir(parent),[])
                else assert.equal((await fs.lstat(parent)).isSymbolicLink(),true)
                assert.deepEqual(await fs.readdir(other),['selected.bin'])
            }finally{await t.destroy()}
        }
    }finally{await rm(dir,{recursive:true,force:true})}
})
test('YMODEM confirmation freezes canonical chosen destination against later object mutation',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'wd-y-recv-frozen-destination-')),f=tabFixture('COM1114'),t=f.tab,original=join(dir,'confirmed.bin'),replacement=join(dir,'unconfirmed.bin')
    try{
        await t.initializeSession();const s=t.session,native=s.serial.port,selected=await localDownload.prepareLocalAtomicDestination(original)
        setupYReceive(t,original,async q=>{assert.ok(q.detail.includes(original));selected.path=replacement;selected.name='unconfirmed.bin';return {response:1}})
        t.platform.pickLocalAtomicDestination=async()=>selected
        const p=t.startYmodemReceive();await driveYReceive(native,Buffer.of(9,0x1a));await p
        assert.deepEqual(await readFile(original),Buffer.of(9,0x1a));await assert.rejects(readFile(replacement),{code:'ENOENT'})
    }finally{await t.destroy();await rm(dir,{recursive:true,force:true})}
})

for(const [i,[kind,recordProtocolRx]] of [['plain',false],['duplicate',false],['fragment',false],['mixed',false],['bad-crc',true],['can',true],['fragment',true]].entries()){
 test('YMODEM final-drain '+kind+' recordProtocolRx='+recordProtocolRx+' preserves RX classification and save boundary',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'wd-y-final-drain-')),gate=deferred();let drains=0
  const port='COM'+(1130+i),f=tabFixture(port,{drainHook:()=>++drains===7?gate.promise:Promise.resolve()}),t=f.tab,destination=join(dir,'selected.bin'),c=new recordingCore.SerialRecordingController()
  try{
   await t.initializeSession();const s=t.session,native=s.serial.port;setupYReceive(t,destination)
   s.profile.name='fixture';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true,recordProtocolRx};s.setRecordingController(c);assert.equal(c.start(s.profile.options.recording,'fixture',port),true)
   const p=t.startYmodemReceive(),content=Buffer.of(0,1,0x1a),{frames}=await driveYReceive(native,content)
   await until(()=>drains===7);assert.equal(s.isTransferActive,true)
   const prompt=Buffer.from('> '),late=Buffer.from('late prompt'),trailer=yReceiveEnd()
   native.emitData(prompt);await until(()=>Buffer.concat(s.received).length===prompt.length)
   const corrupt=Buffer.from(trailer);corrupt[4]^=1
   const bad=kind==='duplicate'?[trailer]:kind==='fragment'?[trailer.subarray(0,1),trailer.subarray(1)]:kind==='mixed'?[Buffer.concat([Buffer.from('ambiguous'),trailer])]:kind==='bad-crc'?[corrupt]:kind==='can'?[Buffer.of(CAN,CAN)]:[]
   if(bad.length){for(const b of bad) {native.emitData(b);await sleep(5)}native.emitData(late);await sleep(10)}
   assert.deepEqual(Buffer.concat(s.received),prompt);assert.deepEqual(Buffer.concat(s.receivedIngress.map(x=>x.data)),prompt)
   gate.resolve();await p
   assert.deepEqual(native.recording,Buffer.from([CRC_REQUEST,ACK,CRC_REQUEST,ACK,NAK,ACK,CRC_REQUEST,ACK]))
   if(bad.length){await until(()=>!s.open);await assert.rejects(readFile(destination),{code:'ENOENT'});assert.doesNotMatch(t.xmodemStatus,/file saved/)}
   else{assert.deepEqual(await readFile(destination),content);assert.equal(s.ordinaryInputAvailable,true)}
   const ended=await c.stop()
   const raw=recordProtocolRx?Buffer.concat([...frames,prompt,...bad,...(bad.length?[late]:[])]):prompt
   assert.deepEqual(await readFile(ended.rawPath),raw)
   assert.equal((await readFile(ended.textPath,'utf8')).replace(/\[[^\]]+\] /g,''),prompt.toString())
  }finally{gate.resolve();await t.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
 })
}

// Explicit ZMODEM upload, using actual SerialTab and cached native binding.
// Protocol vectors are paired with independent peer tests below.
const zInit=()=>Buffer.from(zmodem.zmodemHexHeader(1,0x23000000))
const zResponse=(type,pos=0)=>Buffer.from(zmodem.zmodemHexHeader(type,pos))
const zFileWire=bytes=>Buffer.concat([Buffer.from(zmodem.zmodemBinaryHeader(4,0x01070000,32)),Buffer.from(zmodem.zmodemDataPacket(zmodem.zmodemMetadata('source.bin',bytes.length),32))])
const zDataWire=(bytes,pos=0)=>Buffer.concat([Buffer.from(zmodem.zmodemBinaryHeader(10,pos,32)),Buffer.from(zmodem.zmodemDataPacket(bytes.subarray(pos,pos+1024),32))])
async function driveZUpload(native,bytes,{start=true,finish=true}={}){
 const rx=[zInit(),zResponse(9),zResponse(3,bytes.length),zInit(),zResponse(8)]
 const tx=[zFileWire(bytes),zDataWire(bytes),zResponse(11,bytes.length),zResponse(8),Buffer.from('OO')]
 assert.ok(bytes.length<=1024)
 let n=0
 for(let i=0;i<(finish?tx.length:3);i++){
  if(i===0&&start)await sleep(5)
  native.emitData(rx[i]);n+=tx[i].length;await until(()=>native.recording.length===n)
  assert.deepEqual(native.recording.subarray(n-tx[i].length,n),tx[i])
 }
 return {rx:rx.slice(0,finish?5:3),tx:tx.slice(0,finish?5:3)}
}
test('ZMODEM actual pending exclusive lease excludes sibling transfers, raw RX stays ordinary',async()=>{
 const f=fixture('COM1200'),s=f.session();await s.start();rawYmodem(s)
 try{
  const native=s.serial.port,lease=s.reserveZmodemUpload('source.bin',1)
  assert.equal(s.ordinaryInputAvailable,false);assert.equal(s.isTransferActive,false)
  assert.throws(()=>s.reserveYmodemReceive());assert.throws(()=>s.reserveYmodemUpload('other.bin',1));await assert.rejects(s.receiveXmodem('crc',()=>{}))
  await assert.rejects(s.updateBaudRate(9600));s.feedFromTerminal(Buffer.from('unexpected'));assert.equal(s.queuePayload(Buffer.of(4)).accepted,false)
  const ordinary=zInit();native.emitData(ordinary);await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),ordinary);assert.equal(native.recording.length,0)
  s.feedFromTerminal(Buffer.of(3));assert.equal(lease.isCurrent(),false);assert.equal(s.ordinaryInputAvailable,true)
  const next=s.reserveYmodemUpload('other.bin',1);lease.release();assert.equal(next.isCurrent(),true);await assert.rejects(lease.send(Buffer.of(1),()=>{}),/preparation changed/);next.release()
 }finally{await s.destroy()}
})
test('ZMODEM true default Cancel exact hashed snapshot, no prearm RX interpretation or TX',async()=>{
 const f=tabFixture('COM1201'),t=f.tab;await t.initializeSession()
 try{
  const s=t.session,native=s.serial.port,source=Buffer.of(0,255,26),hash=require('node:crypto').createHash('sha256').update(source).digest('hex')
  const q=setupYmodem(t,yFile('source.bin',source),async q=>{
   assert.equal(q.defaultId,0);assert.equal(q.cancelId,0);assert.deepEqual(q.buttons,['Cancel','Upload']);assert.match(q.detail,/COM1201 at 115200 baud/);assert.match(q.detail,/Upload file: source\.bin \(3 bytes\)/);assert.ok(q.detail.includes(hash))
   assert.match(q.detail,/Remote|remote receiver controls its filesystem/);assert.match(q.detail,/64 MiB, maximum 2 hours/);assert.match(q.detail,/never runs a shell or boot command/)
   native.emitData(zInit());await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),zInit());assert.equal(native.recording.length,0)
   return {response:0}
  })
  await t.startZmodemUpload();assert.equal(q.length,1);assert.equal(native.recording.length,0);assert.equal(s.ordinaryInputAvailable,true);assert.match(t.xmodemStatus,/cancelled; no bytes sent/)
 }finally{await t.destroy()}
})
test('ZMODEM current target and same private snapshot, requires fresh receiver response after pre-drain',async()=>{
 const gate=deferred(),f=tabFixture('COM1202',{drainGate:gate}),t=f.tab;await t.initializeSession()
 try{
  const s=t.session,native=s.serial.port,confirm=deferred(),held=Uint8Array.of(0,255,26),source=Buffer.from(held),q=setupYmodem(t,{name:'source.bin',size:held.length,arrayBuffer:async()=>held.buffer},()=>confirm.promise)
  const p=t.startZmodemUpload();await until(()=>q.length===1);assert.ok(q[0].detail.includes(require('node:crypto').createHash('sha256').update(source).digest('hex')))
  held.fill(99);confirm.resolve({response:1});await until(()=>s.isTransferActive)
  native.emitData(zInit());await until(()=>s.received.length>0);assert.equal(native.recording.length,0,'RX before prior native drain must remain ordinary')
  gate.resolve();await sleep(10);assert.equal(native.recording.length,0,'No replay/proactive invitation after drain')
  const {tx}=await driveZUpload(native,source);await p
  assert.deepEqual(native.recording,Buffer.concat(tx));assert.deepEqual(Buffer.concat(s.received),zInit());assert.deepEqual([...held],[99,99,99]);assert.match(t.xmodemStatus,/ZMODEM upload acknowledged by receiver/)
  assert.equal(t.xmodemSent,source.length);assert.equal(s.ordinaryInputAvailable,true)
 }finally{gate.resolve();await t.destroy()}
})
test('ZMODEM staleness and invalid selected file never arm or read overcap',async()=>{
 for(const [i,kind] of ['focus','safety','profile','file','replacement'].entries()){
  const f=tabFixture('COM'+(1203+i)),t=f.tab;await t.initializeSession();const s=t.session,native=s.serial.port,confirm=deferred(),q=setupYmodem(t,yFile('source.bin',Buffer.of(1)),()=>confirm.promise)
  try{
   const p=t.startZmodemUpload();await until(()=>q.length===1)
   if(kind==='focus'){t.hasFocus=false;t.blurred$.next();t.hasFocus=true}
   if(kind==='safety')t.inputSafetyGeneration++
   if(kind==='profile')s.profile.options.port='changed'
   if(kind==='file')t.xmodemFile=yFile('source.bin',Buffer.of(2))
   if(kind==='replacement'){await t.disconnect();await t.reconnect();assert.notEqual(t.session,s)}
   confirm.resolve({response:1});await p;assert.equal(native.recording.length,0)
   if(kind==='replacement')assert.equal(t.session.serial.port.recording.length,0)
  }finally{confirm.resolve({response:0});await t.destroy()}
 }
 const f=tabFixture('COM1208'),t=f.tab;await t.initializeSession()
 try{
  let reads=0
  for(const [name,size] of [['../bad.bin',1],['CON',1],['big.bin',64*1024*1024+1]]){
   const q=setupYmodem(t,{name,size,arrayBuffer:async()=>{reads++;return new ArrayBuffer(1)}})
   await t.startZmodemUpload();assert.equal(reads,0);assert.equal(q.length,0)
  }
  const q=setupYmodem(t,{name:'source.bin',size:1,arrayBuffer:async()=>new ArrayBuffer(2)})
  await t.startZmodemUpload();assert.equal(q.length,0);assert.equal(t.session.serial.port.recording.length,0);assert.match(t.xmodemStatus,/size changed/)
 }finally{await t.destroy()}
})
for(const [i,[mode,recordProtocolRx]] of [['plain',false],['duplicate',false],['fragment',false],['mixed',true],['cancel-button',true],['cancel-ctrlc',false],['drain-failure',false]].entries()){
 test('ZMODEM actual final OO drain '+mode+' recordProtocolRx='+recordProtocolRx+' exact protocol/ordinary boundary',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'wd-z-final-')),c=new recordingCore.SerialRecordingController(),gate=deferred();let drains=0
  const port='COM'+(1210+i),f=tabFixture(port,{drainHook:()=>++drains===6?gate.promise:Promise.resolve()}),t=f.tab
  try{
   await t.initializeSession();const s=t.session,native=s.serial.port,source=Buffer.of(0,255,26);setupYmodem(t,yFile('source.bin',source))
   s.profile.name='fixture';s.profile.options.recording={autoStart:true,directory:dir,timestampText:true,recordProtocolRx};s.setRecordingController(c);assert.equal(c.start(s.profile.options.recording,'fixture',port),true)
   const before=Buffer.from('before\n'),prompt=Buffer.from('> ');native.emitData(before);await until(()=>c.status.acceptedBytes===before.length)
   const p=t.startZmodemUpload();await until(()=>s.isTransferActive);const {rx,tx}=await driveZUpload(native,source);await until(()=>drains===6)
   native.emitData(prompt);await until(()=>Buffer.concat(s.received).equals(Buffer.concat([before,prompt])))
   let tail=[]
   if(mode==='duplicate')tail=[zResponse(8)]
   if(mode==='fragment')tail=[Buffer.of(42),zResponse(8).subarray(1)]
   if(mode==='mixed')tail=[Buffer.concat([Buffer.from('ambiguous'),zResponse(8)])]
   if(mode==='cancel-button'){t.cancelXmodem();tail=[zResponse(8)]}
   if(mode==='cancel-ctrlc'){s.feedFromTerminal(Buffer.of(3));tail=[Buffer.of(24,42)]}
   for(const b of tail){native.emitData(b);await sleep(5)}
   if(tail.length){const late=Buffer.from('late');tail.push(late);native.emitData(late);await sleep(10)}
   assert.deepEqual(Buffer.concat(s.received),Buffer.concat([before,prompt]));assert.deepEqual(Buffer.concat(s.receivedIngress.map(x=>x.data)),Buffer.concat([before,prompt]))
   if(mode==='drain-failure')gate.reject(new Error('native OO drain failed'));else gate.resolve()
   await p
   if(mode==='plain'){assert.match(t.xmodemStatus,/acknowledged by receiver/);assert.equal(s.ordinaryInputAvailable,true)}
   else{await until(()=>!s.open);assert.doesNotMatch(t.xmodemStatus,/acknowledged by receiver/)}
   assert.deepEqual(native.recording,Buffer.concat(tx))
   const stopped=await c.stop(),expected=recordProtocolRx?Buffer.concat([before,...rx,prompt,...tail]):Buffer.concat([before,prompt])
   assert.deepEqual(await readFile(stopped.rawPath),expected)
   assert.equal((await readFile(stopped.textPath,'utf8')).replace(/\[[^\]]+\] /g,''),'before\n> ')
  }finally{gate.resolve();await t.destroy();await c.stop();await rm(dir,{recursive:true,force:true})}
 })
}

if(process.platform==='linux')for(const [mode,size] of [['normal',263111],['crc16',1025],['corrupt-three',4097],['corrupt-multiple',4097],['drop-ack',4097],['duplicate-ack',4097],['drop-last-ack',4097],['drop-eof-response',4097],['drop-fin-response',4097],['protect',1025],['cancel-held',4097]]){
 test('Linux actual native PTY SerialTab ZMODEM to independent GNU rz: '+mode,{skip:!process.env.LRZSZ_RZ,timeout:55000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'wd-z-native-peer-')),fs=require('node:fs/promises'),crypto=require('node:crypto'),{once}=require('node:events'),{createInterface}=require('node:readline'),{autoDetect}=require('@serialport/bindings-cpp')
  const source=Buffer.from(Array.from({length:size},(_,i)=>(i*71+13)&255));source[source.length-1]=0x1a
  const destination=join(dir,'source.bin')
  if(mode==='protect')await fs.writeFile(destination,'PRESERVE')
  const child=spawn('python3',[resolve(__dirname,'native/zmodemLrzszReceiverPeer.py'),dir,mode,String(size)],{env:process.env})
  const done=once(child,'exit'),lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();child.stderr.pipe(process.stderr);let t
  try{
   const path=(await lines.next()).value;assert.match(path,/^\/dev\/pts\/\d+$/)
   const f=fixture(path),injector={get:key=>key===SerialService?{detectBinding:()=>autoDetect(),listPorts:async()=>[]}:key===ProfilesService?{refreshConfigProxyForProfile:x=>x}:f.injector.get(key)}
   t=new SerialTabComponent(injector,{show:async()=>9600});t.profile=f.profile;await t.initializeSession();assert.equal(t.session.open,true)
   const s=t.session,questions=setupYmodem(t,yFile('source.bin',source)),transfer=t.startZmodemUpload()
   await until(()=>s.isTransferActive);await sleep(20);assert.equal(s.txQueuedBytes,0);child.stdin.write('go\n')
   if(mode==='cancel-held'){const held=JSON.parse((await lines.next()).value);assert.equal(held.held,true);assert.equal(held.position,1024);assert.ok(held.forwardedRxBytes>0);await until(()=>s.rxBytes===held.forwardedRxBytes);t.cancelXmodem()}
   await transfer
   const failure=['drop-fin-response','protect','cancel-held'].includes(mode)
   if(failure){await until(()=>!s.open);assert.doesNotMatch(t.xmodemStatus,/acknowledged by receiver/);child.stdin.write('stop\n')}
   else {assert.match(t.xmodemStatus,/ZMODEM upload acknowledged by receiver/);assert.equal(t.xmodemSent,size);assert.equal(s.ordinaryInputAvailable,true);assert.deepEqual(await fs.readFile(destination),source)}
   const evidence=JSON.parse((await lines.next()).value);assert.equal(evidence.ok,!failure);assert.equal(evidence.mode,mode);assert.equal(questions.length,1)
   if(!failure){assert.equal(evidence.peerExit,0);assert.equal(evidence.destinationSHA256,crypto.createHash('sha256').update(source).digest('hex'));assert.equal(evidence.destinationBytes,size)}
   if(mode==='protect'){assert.deepEqual(await fs.readFile(destination),Buffer.from('PRESERVE'));assert.equal(evidence.positions.length,0)}
   if(mode==='cancel-held'){assert.ok(evidence.held);assert.deepEqual(evidence.positions,[[0,32]])}
   if(mode==='corrupt-three'){assert.deepEqual(evidence.faults,[1024,1024,1024]);assert.equal(evidence.positions.filter(x=>x[0]===1024).length,4)}
   if(mode==='corrupt-multiple'){assert.deepEqual(evidence.faults,[1024,2048,3072]);assert.ok(evidence.positions.every(x=>x[1]===16))}
   if(mode==='crc16')assert.ok(evidence.positions.every(x=>x[1]===16))
   if(['drop-ack','duplicate-ack','drop-last-ack','drop-eof-response','drop-fin-response'].includes(mode))assert.equal(evidence.faults.length,1)
   assert.equal(s.txQueuedBytes,evidence.txBytes);assert.equal(s.rxBytes,evidence.rxBytes)
   await t.destroy();assert.equal((await done)[0],0)
  }finally{await t?.destroy();child.kill();await rm(dir,{recursive:true,force:true})}
 })
}

function setupZBatch(t, files, show=async()=>({response:1})){
 const q=setupYmodem(t,null,show);t.zmodemBatchFiles=files;return q
}
const batchInputs=()=>[{name:'first.bin',bytes:Buffer.of(0,255,26,7,1)},{name:'second.bin',bytes:Buffer.of(2,3,4)},{name:'third.bin',bytes:Buffer.of(5)}]
const batchFile=f=>yFile(f.name,f.bytes)
async function batchWire(native,files,width,mode='complete'){
 const init=Buffer.from(zmodem.zmodemHexHeader(1,width===32?0x23000000:0x03000000))
 const expected=[];let count=0
 const step=async(rx,tx)=>{native.emitData(rx);expected.push(tx);count+=tx.length;await until(()=>native.recording.length===count);assert.deepEqual(native.recording,Buffer.concat(expected))}
 await sleep(10)
 let trigger=init
 for(const [i,f] of files.entries()){
  await step(trigger,Buffer.concat([Buffer.from(zmodem.zmodemBinaryHeader(4,0x01070000,width)),Buffer.from(zmodem.zmodemDataPacket(zmodem.zmodemMetadata(f.name,f.bytes.length),width))]))
  if(i===1&&mode==='skip'){native.emitData(zResponse(5));return expected}
  await step(zResponse(9),Buffer.concat([Buffer.from(zmodem.zmodemBinaryHeader(10,0,width)),Buffer.from(zmodem.zmodemDataPacket(f.bytes,width))]))
  await step(zResponse(3,f.bytes.length),zResponse(11,f.bytes.length))
  if(i===0&&mode==='cancel'){native.emitData(init);return expected}
  trigger=init
 }
 await step(init,zResponse(8));await step(zResponse(8),Buffer.from('OO'));return expected
}
test('ZMODEM batch actual reservation exclusive, immutable metadata, stale release no TX',async()=>{
 const f=fixture('COM1300'),s=f.session();await s.start();rawYmodem(s)
 try{
  const native=s.serial.port,entries=[{name:'first.bin',size:1},{name:'second.bin',size:2}],lease=s.reserveZmodemBatchUpload(entries)
  entries[1].size=9;assert.equal(s.ordinaryInputAvailable,false);assert.equal(s.isTransferActive,false)
  assert.throws(()=>s.reserveZmodemUpload('other.bin',1));assert.throws(()=>s.reserveYmodemReceive());assert.throws(()=>s.reserveZmodemBatchUpload(entries));await assert.rejects(s.updateBaudRate(9600))
  const ordinary=zInit();native.emitData(ordinary);await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),ordinary)
  await assert.rejects(lease.send([Buffer.of(1),Buffer.of(2)],()=>{}),/changed/)
  lease.release();assert.equal(s.ordinaryInputAvailable,true);await assert.rejects(lease.send([Buffer.of(1),Buffer.of(2,3)],()=>{}),/changed/)
  assert.equal(native.recording.length,0)
 }finally{await s.destroy()}
})
test('ZMODEM batch actual default Cancel lists every file, target and digest, zero TX',async()=>{
 const f=tabFixture('COM1301'),t=f.tab;await t.initializeSession()
 try{
  const s=t.session,native=s.serial.port,files=batchInputs().map(batchFile)
  const q=setupZBatch(t,files,async q=>{
   assert.equal(q.defaultId,0);assert.equal(q.cancelId,0);assert.deepEqual(q.buttons,['Cancel','Upload batch']);assert.match(q.detail,/COM1301 at 115200 baud/);assert.match(q.detail,/first\.bin \(5 bytes\)/);assert.match(q.detail,/second\.bin \(3 bytes\)/);assert.match(q.detail,/third\.bin \(1 bytes\)/);assert.match(q.detail,/Batch SHA-256: [a-f0-9]{64}/)
   native.emitData(zInit());await until(()=>s.received.length>0);assert.deepEqual(Buffer.concat(s.received),zInit());assert.equal(native.recording.length,0)
   return {response:0}
  })
  await t.startZmodemBatchUpload();assert.equal(q.length,1);assert.equal(native.recording.length,0);assert.equal(s.ordinaryInputAvailable,true);assert.equal(t.zmodemBatchFiles.length,0)
 }finally{await t.destroy()}
})
test('ZMODEM batch selection/focus/profile/reconnect and file change invalidate confirmation with zero TX',async()=>{
 for(const [i,kind] of ['focus','profile','file','selection','replacement'].entries()){
  const f=tabFixture('COM'+(1302+i)),t=f.tab;await t.initializeSession();const s=t.session,native=s.serial.port,confirm=deferred(),files=batchInputs().map(batchFile),q=setupZBatch(t,files,()=>confirm.promise)
  try{
   const p=t.startZmodemBatchUpload();await until(()=>q.length===1)
   if(kind==='focus'){t.hasFocus=false;t.blurred$.next();t.hasFocus=true}
   if(kind==='profile')s.profile.options.port='changed'
   if(kind==='file')files[1].size++
   if(kind==='selection')t.zmodemBatchFiles=[...files]
   if(kind==='replacement'){await t.disconnect();await t.reconnect();assert.notEqual(t.session,s)}
   confirm.resolve({response:1});await p;assert.equal(native.recording.length,0)
   if(kind==='replacement')assert.equal(t.session.serial.port.recording.length,0)
  }finally{confirm.resolve({response:0});await t.destroy()}
 }
})
for(const [i,width] of [16,32].entries())test('ZMODEM actual serial batch CRC'+width+' exact confirmed snapshots',async()=>{
 const f=tabFixture('COM'+(1310+i)),t=f.tab;await t.initializeSession()
 try{
  const files=batchInputs(),held=files.map(f=>Uint8Array.from(f.bytes)),confirm=deferred(),q=setupZBatch(t,files.map((f,i)=>({name:f.name,size:f.bytes.length,arrayBuffer:async()=>held[i].buffer})),()=>confirm.promise)
  const s=t.session,native=s.serial.port,p=t.startZmodemBatchUpload();await until(()=>q.length===1);for(const h of held)h.fill(99);confirm.resolve({response:1})
  await until(()=>s.isTransferActive);const tx=await batchWire(native,files,width);await p
  assert.deepEqual(native.recording,Buffer.concat(tx));assert.match(t.xmodemStatus,/batch acknowledged by receiver/);assert.equal(t.xmodemSent,9);assert.equal(s.ordinaryInputAvailable,true);assert.ok(held.every(h=>h.every(b=>b===99)));assert.equal(t.zmodemBatchFiles.length,0)
 }finally{await t.destroy()}
})
for(const [i,mode] of ['skip','cancel','blur'].entries())test('ZMODEM actual serial batch '+mode+' stops queue',async()=>{
 const f=tabFixture('COM'+(1312+i)),t=f.tab;await t.initializeSession()
 try{
  const files=batchInputs();setupZBatch(t,files.map(batchFile));const s=t.session,native=s.serial.port,p=t.startZmodemBatchUpload();await until(()=>s.isTransferActive)
  const tx=await batchWire(native,files,32,mode==='blur'?'cancel':mode)
  if(mode==='cancel'){await sleep(10);t.cancelXmodem()}
  if(mode==='blur'){await sleep(10);t.hasFocus=false;t.blurred$.next()}
  await p;await until(()=>!s.open);assert.deepEqual(native.recording,Buffer.concat(tx));assert.equal(t.xmodemSent,5);assert.doesNotMatch(t.xmodemStatus,/acknowledged by receiver/);assert.equal(t.zmodemBatchFiles.length,0)
 }finally{await t.destroy()}
})

// Cross-feature proof using the production terminal clipboard methods (requires clipboard safety).
function installProductionClipboardActions(){
 const baseFile=resolve(__dirname,'../../tabby-terminal/src/api/baseTerminalTab.component.ts'),helperFile=resolve(__dirname,'../../tabby-terminal/src/helpers.ts')
 const base=ts.createSourceFile(baseFile,readFileSync(baseFile,'utf8'),ts.ScriptTarget.Latest,true),helper=ts.createSourceFile(helperFile,readFileSync(helperFile,'utf8'),ts.ScriptTarget.Latest,true)
 const klass=base.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='BaseTerminalTabComponent')
 const paste=klass.members.find(m=>m.name?.getText(base)==='paste').getText(base),send=klass.members.find(m=>m.name?.getText(base)==='sendInput').getText(base)
 const normalize=helper.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='normalizePasteLineEndings').getText(helper).replace(/^export /,'')
 const body=ts.transpileModule(normalize+'\nclass ClipboardActions { '+paste+'\n'+send+' }',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
 const proto=new Function('OSC_FOCUS_IN','OSC_FOCUS_OUT',body+'\nreturn ClipboardActions.prototype')(Buffer.from('\x1b[I'),Buffer.from('\x1b[O'))
 ConnectableComponent.prototype.paste=proto.paste;ConnectableComponent.prototype.sendInput=proto.sendInput
}
function setupClipboardSerial(t,files,show){
 installProductionClipboardActions();const questions=setupZBatch(t,files,show)
 t.pasteSessionGeneration=0;t.pasteConfirmationPending=false
 t.config={store:{terminal:{bracketedPaste:false,warnOnMultilinePaste:true,trimWhitespaceOnPaste:false,replaceNewlinesWithSpacesOnPaste:false,scrollOnInput:false}}}
 t.frontend.supportsBracketedPaste=()=>false;t.platform.readClipboard=()=>'\x03'
 return questions
}
test('Serial clipboard review owns input before transfer; all UI and direct transfer entry points remain inert',async()=>{
 const f=tabFixture('COM1320'),t=f.tab;await t.initializeSession()
 try{
  const s=t.session,native=s.serial.port,files=batchInputs().map(batchFile),confirm=deferred(),questions=setupClipboardSerial(t,files,()=>confirm.promise)
  t.xmodemFile=files[0]
  const pending=t.paste('\x03');await until(()=>questions.length===1);assert.match(questions[0].message,/control characters/);assert.equal(questions[0].defaultId,1)
  await Promise.all([t.startXmodem(),t.startXmodemReceive(),t.startYmodemUpload(),t.startYmodemReceive(),t.startZmodemUpload(),t.startZmodemReceive(),t.startZmodemBatchUpload()]);assert.equal(questions.length,1);assert.equal(t.xmodemBusy,false)
  assert.throws(()=>s.reserveZmodemBatchUpload(batchInputs().map(f=>({name:f.name,size:f.bytes.length}))));assert.throws(()=>s.reserveZmodemReceive());await assert.rejects(s.sendXmodem(Buffer.of(1),()=>{}));assert.equal(native.recording.length,0)
  confirm.resolve({response:0});await pending;await until(()=>native.recording.length===1);assert.deepEqual(native.recording,Buffer.of(3))
  const lease=s.reserveZmodemReceive();lease.release();assert.equal(s.ordinaryInputAvailable,true)
 }finally{await t.destroy()}
})
for(const [i,state] of ['pre-read','active'].entries())test('Serial clipboard Ctrl-C cannot cancel '+state+' batch while physical Ctrl-C still cancels',async()=>{
 const f=tabFixture('COM'+(1321+i)),t=f.tab;await t.initializeSession()
 const readGate=deferred(),confirm=deferred()
 try{
  const s=t.session,native=s.serial.port,files=batchInputs().map(batchFile)
  if(state==='pre-read'){const original=files[0].arrayBuffer;files[0].arrayBuffer=()=>readGate.promise.then(original)}
  const q=setupClipboardSerial(t,files,()=>confirm.promise),transfer=t.startZmodemBatchUpload()
  if(state==='active'){await until(()=>q.length===1);confirm.resolve({response:1});await until(()=>s.isTransferActive)}
  else await until(()=>!s.ordinaryInputAvailable)
  await t.paste('\x03');assert.equal(q.length,state==='active'?1:0);assert.equal(native.recording.length,0)
  assert.equal(s.isTransferActive,state==='active');s.feedFromTerminal(Buffer.of(3));readGate.resolve();await transfer
  assert.equal(native.recording.length,0);assert.doesNotMatch(t.xmodemStatus,/acknowledged by receiver/)
  if(state==='pre-read'){assert.equal(s.open,true);assert.equal(s.ordinaryInputAvailable,true)}else await until(()=>!s.open)
 }finally{readGate.resolve();confirm.resolve({response:1});await t.destroy()}
})
