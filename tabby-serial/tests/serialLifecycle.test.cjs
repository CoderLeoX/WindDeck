// Test actual production TS with upstream locked SerialPortStream + MockBinding;
// Angular and BaseSession are lightweight test-only stubs. No hardware access.
const {test}=require('node:test'), assert=require('node:assert/strict')
const {readFileSync}=require('node:fs'), {resolve}=require('node:path'), {createRequire}=require('node:module')
const ts=require('typescript'), {SerialPortStream}=require('@serialport/stream'), {MockBinding}=require('@serialport/binding-mock')
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const tick=()=>new Promise(r=>setImmediate(r)),sleep=ms=>new Promise(r=>setTimeout(r,ms))
class Subject{constructor(){this.data=[];this.listeners=new Set;this.completed=false}next(v){if(!this.completed){this.data.push(v);for(const fn of [...this.listeners])fn(v)}}subscribe(fn){this.listeners.add(fn);return{unsubscribe:()=>this.listeners.delete(fn)}}complete(){this.completed=true;this.listeners.clear()}}
class BaseSession{constructor(logger){this.logger=logger;this.middleware=[];this.loginCalls=0;this.loginScriptProcessor={executeUnconditionalScripts:()=>this.loginCalls++};this.received=[];this.closed=new Subject;this.destroyed=new Subject;this.destroyed$=this.destroyed}setLoginScriptsOptions(){}releaseInitialDataBuffer(){}emitOutput(data){this.received.push(data)}async destroy(){if(this.open){this.open=false;this.closed.next();this.destroyed.next();await this.gracefullyKillProcess()}this.middlewareClosed=true}}
class Processor{start(){this.started=true}resize(){}}
class Dummy{} class SerialService{} class NotificationsService{} class LogService{} class NgZone{} class ProfilesService{}
const stubs={'strip-ansi':x=>x,'@angular/core':{Injector:Dummy,NgZone},rxjs:{Subject},'@serialport/stream':{SerialPortStream},'tabby-core':{NotificationsService,LogService},'tabby-terminal':{BaseSession,TerminalStreamProcessor:Processor,InputProcessor:Dummy,UTF8SplitterMiddleware:Dummy,SessionMiddleware:Dummy},'./services/serial.service':{SerialService}}
function load(relative,custom={}){const file=resolve(__dirname,'../src',relative);const {outputText}=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}});const mod={exports:{}};const local=createRequire(file);new Function('require','module','exports',outputText)(n=>custom[n]??stubs[n]??local(n),mod,mod.exports);return mod.exports}
const windows=load('services/windowsBinding.ts'), payload=load('serialPayload.ts'), recovery=load('services/ch340Recovery.ts',{'./windowsBinding':windows}),deadline=load('../../tabby-terminal/src/recording/serialDeadline.ts')
const {guardWindowsBinding,normalizeWindowsPort,pendingWindowsClose}=windows,{recoverCH340}=recovery
const sender=load('xmodemSender.ts'), receiver=load('xmodemReceiver.ts',{'./xmodemSender':sender}), ymodem=load('ymodemUpload.ts',{'./xmodemSender':sender}), ymodemReceive=load('ymodemReceive.ts',{'./xmodemSender':sender}), zmodem=load('zmodemUpload.ts',{'./xmodemSender':sender}), zmodemReceive=load('zmodemReceive.ts',{'./xmodemSender':sender,'./zmodemUpload':zmodem}), controller=load('xmodemSession.ts',{'./xmodemSender':sender,'./xmodemReceiver':receiver,'./ymodemUpload':ymodem,'./ymodemReceive':ymodemReceive,'./zmodemUpload':zmodem,'./zmodemReceive':zmodemReceive})
const logCore=load('../../tabby-terminal/src/recording/dailySessionLog.ts'), recordingCore=load('../../tabby-terminal/src/recording/serialRecording.ts',{'./dailySessionLog':logCore})
const {SerialSession}=load('api.ts',{'./services/windowsBinding':windows,'./serialPayload':payload,'./xmodemSession':controller})
function fake({close=()=>Promise.resolve(),open=()=>Promise.resolve(),vendor='1a86',product='7523',path='COM1',listGate}={}){const log=[];const binding=guardWindowsBinding({async list(){if(listGate)await listGate.promise;return [{path,vendorId:vendor,productId:product}]},async open(opts){log.push(['open',opts]);await open();return {isOpen:true,id:opts.path,async close(){log.push(['close']);this.isOpen=false;await close()},getId(){return this.id}}}});return {binding,log}}
test('normalizes Windows port aliases',()=>{assert.equal(normalizeWindowsPort('com1'),'COM1');assert.equal(normalizeWindowsPort('\\\\.\\com1'),'COM1')})
test('late native open blocks competing alias; rejected open releases',async()=>{const d=deferred(),a=fake({open:()=>d.promise}),b=fake();const p=a.binding.open({path:'COM2'});await assert.rejects(b.binding.open({path:'com2'}),/already open or closing/);d.reject(Error('SetCommState code 31'));await assert.rejects(p,/code 31/);const h=await b.binding.open({path:'COM2'});await h.close()})
test('isOpen false while native close pending; duplicate close shares promise',async()=>{const d=deferred(),a=fake({close:()=>d.promise});const h=await a.binding.open({path:'COM3'});assert.equal(h.getId(),'COM3');const p=h.close();await Promise.resolve();assert.equal(h.isOpen,false);assert.equal(p,pendingWindowsClose(h));assert.equal(h.close(),p);await assert.rejects(a.binding.open({path:'\\\\.\\com3'}),/already open or closing/);assert.equal(a.log.length,2);d.resolve();await p;const next=await a.binding.open({path:'COM3'});await next.close()})
test('native close failure sticky quarantine, other port unaffected',async()=>{const a=fake({close:()=>Promise.reject(Error('CloseHandle failed'))});const h=await a.binding.open({path:'COM4'});await assert.rejects(h.close(),/CloseHandle failed/);await assert.rejects(h.close(),/CloseHandle failed/);await assert.rejects(a.binding.open({path:'com4'}),/Restart the application/);assert.equal(a.log.length,2);const b=fake(),next=await b.binding.open({path:'COM5'});await next.close()})
test('explicit CH340 recovery uses only temporary alternate rate, closes before normal rate',async()=>{const a=fake({path:'COM201'}),opts={path:'COM201',baudRate:115200};assert.equal(await recoverCH340(a.binding,opts,()=>true),true);assert.deepEqual(a.log,[['open',{...opts,baudRate:9600}],['close']]);assert.equal(opts.baudRate,115200);const h=await a.binding.open(opts);await h.close()})
test('CH340 recovery strict vendor and product',async()=>{const a=fake({path:'COM202',vendor:'0403'});await assert.rejects(recoverCH340(a.binding,{path:'COM202',baudRate:115200},()=>true),/not a verified CH340/);assert.deepEqual(a.log,[])})
test('cancel recovery during enumeration prevents temporary open',async()=>{const d=deferred(),a=fake({path:'COM203',listGate:d});let valid=true;const p=recoverCH340(a.binding,{path:'COM203',baudRate:115200},()=>valid);valid=false;d.resolve();assert.equal(await p,false);assert.deepEqual(a.log,[])})
test('cancel recovery during native open still closes temporary handle',async()=>{const d=deferred(),a=fake({path:'COM204',open:()=>d.promise});let valid=true;const p=recoverCH340(a.binding,{path:'COM204',baudRate:115200},()=>valid);await tick();valid=false;d.resolve();assert.equal(await p,false);assert.deepEqual(a.log.map(x=>x[0]),['open','close'])})
test('temporary close failure prevents normal reconnect',async()=>{const a=fake({path:'COM205',close:()=>Promise.reject(Error('close failed'))}),opts={path:'COM205',baudRate:115200};await assert.rejects(recoverCH340(a.binding,opts,()=>true),/close failed/);await assert.rejects(a.binding.open(opts),/Restart the application/)})
function fixture(name,{openGate,closeGate,closeError,noPort,updateGate,updateError}={}){MockBinding.createPort(name,{echo:true,record:true,vendorId:'1a86',productId:'7523'});const events=[],messages=[];const raw={list:()=>MockBinding.list(),async open(options){events.push('native open start');if(openGate)await openGate.promise;const port=await MockBinding.open(options);events.push('native open done');const update=port.update.bind(port);port.update=async opts=>{if(updateGate)await updateGate.promise;if(updateError)throw updateError;return update(opts)};const original=port.close.bind(port);port.close=async()=>{events.push('native close start');if(closeGate)await closeGate.promise;if(closeError)throw closeError;await original();events.push('native close done')};return port}};const binding=guardWindowsBinding(raw),services=new Map([[LogService,{create:()=>({info(){}})}],[NgZone,{run:cb=>cb()}],[NotificationsService,{error:msg=>messages.push(msg)}],[SerialService,{detectBinding:()=>binding,listPorts:async()=>[]}]]);const profile={options:{port:noPort?'':name,baudrate:115200,databits:8,stopbits:1,parity:'none',rtscts:false,xon:false,xoff:false,xany:false,input:{}}};const injector={get:x=>services.get(x)};return {session:()=>new SerialSession(injector,{options:{...profile.options}}),events,messages,injector,profile}}
test('cancel delayed native open closes actual handle, no login',async()=>{const d=deferred(),f=fixture('COM101',{openGate:d}),s=f.session(),opening=s.start(),destroy=s.destroy();assert.equal(destroy,s.destroy());assert.equal(s.open,false);d.resolve();await opening;await destroy;assert.equal(s.open,false);assert.equal(s.serial.isOpen,false);assert.equal(s.loginCalls,0);assert.equal(s.middlewareClosed,true);assert.deepEqual(f.events,['native open start','native open done','native close start','native close done'])})
test('native closing callback delays destruction and successful next open',async()=>{const d=deferred(),f=fixture('COM102',{closeGate:d}),s=f.session();await s.start();const closing=s.destroy();await tick();assert.equal(s.serial.isOpen,false);assert.equal(s.middlewareClosed,undefined);const next=f.session();await assert.rejects(next.start(),/already open or closing/);await next.destroy();d.resolve();await closing;const fresh=f.session();await fresh.start();assert.deepEqual(f.events.slice(0,6),['native open start','native open done','native close start','native close done','native open start','native open done']);await fresh.destroy()})
test('no port clearly reported without native I/O',async()=>{const f=fixture('COM103',{noPort:true}),s=f.session();await assert.rejects(s.start(),/No serial ports available/);await s.destroy();assert.deepEqual(f.events,[])})
test('native close failure propagates and quarantines binding',async()=>{const f=fixture('COM104',{closeError:Error('CloseHandle failure')}),s=f.session();await s.start();await assert.rejects(s.destroy(),/CloseHandle failure/);assert.ok(s.middlewareClosed);assert.ok(f.messages[0].includes('Serial close failed'));const next=f.session();await assert.rejects(next.start(),/Restart the application/);await next.destroy();assert.deepEqual(f.events,['native open start','native open done','native close start'])})
test('real stream binary echo, no writes after close',async()=>{const f=fixture('COM105'),s=f.session();await s.start();const bytes=Buffer.from([0,13,255]);s.write(bytes);for(let n=0;n<20&&!s.received.length;n++)await tick();assert.deepEqual(Buffer.concat(s.received),bytes);await s.destroy();s.write(Buffer.from('forbidden'));assert.deepEqual(s.serial.port.recording,bytes);assert.equal(s.serial.isOpen,false)})
class ConnectableComponent{static styles=[];toggleLogBrowseMode(){this.logBrowseMode=!this.logBrowseMode}sendInput(data){this.session?.write(Buffer.from(data))}constructor(injector){this.injector=injector;this.hostApp={platform:'Windows'};this.frontend={resetTerminalModes(){},clear(){}};this.translate={instant:x=>x};this.size={columns:80,rows:24};this.writes=[];this.notifications={error:m=>this.writes.push(m),notice:m=>this.writes.push(m)};this.zone={run:cb=>cb()};this.platform={showMessageBox:async()=>({response:0})}}async initializeSession(){this.isDisconnectedByHand=false;this.reconnectOffered=false}async trackWorkspaceConnectionInitialization(initialize){await initialize()}setSession(s){this.sub?.unsubscribe();this.session=s;this.sub=s?.destroyed$.subscribe(()=>this.onSessionDestroyed())}onSessionDestroyed(){this.setSession(null)}startSpinner(){this.spinning=true}stopSpinner(){this.spinning=false}offerReconnection(){this.reconnectOffered=true}write(m){this.writes.push(m)}async destroy(){this.frontend=undefined;await this.session?.destroy()}}
const identity=x=>x
const logFixtures=require('./serialTabRecordingFixture.cjs')(load,{logCore,recordingCore,deadline,Dummy,identity})
const {SerialTabComponent}=load('components/serialTab.component.ts',{'@biesbjerg/ngx-translate-extract-marker':{marker:identity},'ansi-colors':{black:{bgRed:identity,bgWhite:identity},red:identity},'@angular/core':logFixtures.angular,'tabby-core':{Platform:{Windows:'Windows'},ProfilesService,SelectorService:Dummy},'tabby-terminal':{ConnectableTerminalTabComponent:ConnectableComponent,BaseTerminalTabComponent:ConnectableComponent,...logFixtures.terminal},'./serialRecordingPanel.component':logFixtures.panel,'../api':{SerialSession,BAUD_RATES:[9600,115200]},'../serialPayload':payload,'../serialRecording':recordingCore,'../services/serial.service':{SerialService},'../services/ch340Recovery':recovery,'../services/serialDeadline':deadline,'./serialTab.component.pug':''})
function tabFixture(name,config){const f=fixture(name,config);const injector={get:s=>s===ProfilesService?{refreshConfigProxyForProfile:x=>x}:f.injector.get(s)};const tab=new SerialTabComponent(injector,{show:async()=>9600});tab.profile=f.profile;return {...f,tab}}
test('overlapping reconnect waits close; stale destroyed event cannot remove replacement',async()=>{const d=deferred(),f=tabFixture('COM106',{closeGate:d}),t=f.tab;await t.initializeSession();const old=t.session,a=t.reconnect(),b=t.reconnect();await tick();assert.equal(f.events.filter(x=>x==='native open start').length,1);assert.equal(t.session,null);d.resolve();await Promise.all([a,b]);assert.equal(t.session.open,true);assert.notEqual(t.session,old);assert.equal(t.spinning,false);const fresh=t.session;old.destroyed.next();assert.equal(t.session,fresh);assert.deepEqual(f.events.slice(0,6),['native open start','native open done','native close start','native close done','native open start','native open done']);await t.destroy()})
test('disconnect during open cancels stale spinner/login',async()=>{const d=deferred(),f=tabFixture('COM107',{openGate:d}),t=f.tab,a=t.initializeSession();for(let n=0;n<20&&!t.session;n++)await tick();const s=t.session;assert.ok(s);const b=t.disconnect();d.resolve();await Promise.all([a,b]);assert.equal(t.session,null);assert.equal(t.spinning,false);assert.equal(s.loginCalls,0);assert.equal(t.reconnectOffered,true);assert.deepEqual(f.events,['native open start','native open done','native close start','native close done']);await t.destroy()})
test('UI teardown does not await hung native close, warns and retains lease',async()=>{const d=deferred(),f=tabFixture('COM108',{closeGate:d}),t=f.tab;t.operationTimeoutMs=20;await t.initializeSession();const old=t.session;await t.destroy();assert.equal(t.frontend,undefined);assert.equal(t.session,null);await sleep(30);assert.ok(t.writes.some(x=>x.includes('Serial close did not complete')));const next=f.session();await assert.rejects(next.start(),/already open or closing/);await next.destroy();d.resolve();await old.destroy();const fresh=f.session();await fresh.start();await fresh.destroy()})
test('open UI deadline cancels stale attempt, blocks second native open until late cleanup',async()=>{const d=deferred(),f=tabFixture('COM109',{openGate:d}),t=f.tab;t.operationTimeoutMs=20;const init=t.initializeSession();for(let n=0;n<20&&!t.session;n++)await tick();const old=t.session;await init;assert.equal(t.session,null);assert.equal(t.spinning,false);assert.ok(t.writes.some(x=>x.includes('Serial open did not complete')));await t.reconnect();assert.equal(f.events.filter(x=>x==='native open start').length,1);d.resolve();await old.destroy();assert.equal(old.loginCalls,0);assert.equal(old.serial.isOpen,false);await t.reconnect();assert.equal(t.session.open,true);await t.destroy()})
test('baud reject leaves native and profile values unchanged',async()=>{const f=tabFixture('COM110',{updateError:Error('SetCommState fail')}),t=f.tab;await t.initializeSession();await t.changeBaudRate();assert.equal(t.profile.options.baudrate,115200);assert.equal(t.session.serial.baudRate,115200);assert.ok(t.writes.some(x=>x.includes('SetCommState fail')));await t.destroy()})
test('baud success persists only after callback within current session',async()=>{const d=deferred(),f=tabFixture('COM111',{updateGate:d}),t=f.tab;await t.initializeSession();const p=t.changeBaudRate();await tick();assert.equal(t.profile.options.baudrate,115200);d.resolve();await p;assert.equal(t.profile.options.baudrate,9600);assert.equal(t.session.serial.baudRate,9600);await t.destroy()})
test('baud deadline retains native update before close/reconnect, profile remains original',async()=>{const d=deferred(),f=tabFixture('COM112',{updateGate:d}),t=f.tab;t.operationTimeoutMs=20;await t.initializeSession();const old=t.session;await t.changeBaudRate();assert.equal(t.session,null);assert.equal(t.profile.options.baudrate,115200);assert.ok(t.writes.some(x=>x.includes('baud rate change did not complete')));await t.reconnect();assert.equal(f.events.filter(x=>x==='native open start').length,1);assert.equal(f.events.includes('native close start'),false);d.resolve();await old.destroy();await t.reconnect();assert.equal(t.profile.options.baudrate,115200);assert.equal(t.session.serial.baudRate,115200);await t.destroy()})
test('manual recovery duplicate clicks ignored; temporary close precedes reconnect',async()=>{const f=tabFixture('COM113'),t=f.tab;t.retryBaud=9600;await Promise.all([t.recoverCH340(),t.recoverCH340()]);assert.deepEqual(f.events,['native open start','native open done','native close start','native close done','native open start','native open done']);assert.equal(t.profile.options.baudrate,115200);assert.equal(t.session.serial.baudRate,115200);await t.destroy()})
test('cancel recovery while temporary open pending: no reconnect and no leak',async()=>{const d=deferred(),f=tabFixture('COM114',{openGate:d}),t=f.tab;t.retryBaud=9600;const r=t.recoverCH340();for(let n=0;n<20&&!f.events.includes('native open start');n++)await tick();assert.ok(f.events.includes('native open start'));const p=t.disconnect();d.resolve();await Promise.all([r,p]);assert.equal(t.session,null);assert.deepEqual(f.events,['native open start','native open done','native close start','native close done']);await t.destroy()})
test('existing HEX capture and payload path preserved',async()=>{const f=tabFixture('COM115'),t=f.tab;t.setReceiveHexDump(true);await t.initializeSession();const s=t.session,bytes=Buffer.from([0,255,13]);assert.equal(s.queuePayload(bytes).accepted,true);for(let n=0;n<20&&!s.received.length;n++)await tick();assert.deepEqual(Buffer.concat(s.received),bytes);assert.deepEqual(Buffer.concat(s.receiveBytes.data),bytes);assert.notEqual(s.receiveBytes.data[0],s.received[0]);await t.destroy();assert.equal(s.queuePayload(bytes).accepted,false)})

test('Windows native receives canonical COM1 / COM10+ once, including explicit Win32 alias; other paths stay intact',async()=>{
 const a=fake()
 // bindings-cpp 11.0.3 prefixes Windows COM names itself before CreateFile.
 for(const [requested,canonical] of [
    ['COM1','COM1'],['COM10','COM10'],['COM257','COM257'],
    ['com10','COM10'],[String.raw`\\.\com10`,'COM10'],
    ['/dev/ttyUSB0','/dev/ttyUSB0'],[String.raw`\\?\USB#special`,String.raw`\\?\USB#special`],
 ]){
    const options={path:requested,baudRate:115200,dataBits:8,stopBits:1,parity:'none',rtscts:false,xon:false,xoff:false}
    const h=await a.binding.open(options)
    try{
       assert.deepEqual(a.log.at(-1),['open',{...options,path:canonical}])
       assert.equal(options.path,requested)
    }finally{await h.close()}
 }
})
test('actual SerialSession opens explicit Win32 COM alias using canonical native path',async()=>{
 const f=fixture('COM120');f.profile.options.port=String.raw`\\.\com120`
 const s=f.session()
 try{
    await s.start();assert.equal(s.open,true)
    const data=Buffer.from([0,255,13]);s.write(data)
    for(let n=0;n<20&&!s.received.length;n++)await tick()
    assert.deepEqual(Buffer.concat(s.received),data)
    assert.deepEqual(s.serial.port.recording,data)
    assert.equal(s.profile.options.port,String.raw`\\.\com120`)
 }finally{await s.destroy()}
})

test('serial traffic status counts raw receive/local queued send, reset touches no wire, reconnect starts fresh',async()=>{
 const f=tabFixture('COM199'),t=f.tab;await t.initializeSession();const s=t.session
 try{
   assert.match(t.serialLineSettings,/115200 · 8N1 · No flow control/)
   t.setReceiveHexDump(true)
   s.write(Buffer.from([0,255]));assert.equal(s.queuePayload(Buffer.from([13,10,65])).accepted,true)
   for(let n=0;n<100&&s.rxBytes!==5;n++)await tick()
   assert.equal(s.txQueuedBytes,5);assert.equal(s.rxBytes,5)
   assert.deepEqual(s.serial.port.recording,Buffer.from([0,255,13,10,65]))
   t.rxHexCapture.append(Buffer.from([1]));t.clearRxHex();assert.equal(t.rxHexCapture.text,'')
   t.resetTrafficCounters();assert.equal(s.rxBytes,0);assert.equal(s.txQueuedBytes,0)
   assert.deepEqual(s.serial.port.recording,Buffer.from([0,255,13,10,65]))
   s.serial.port.emitData(Buffer.from([0x41,0x42]));for(let n=0;n<100&&s.rxBytes!==2;n++)await tick()
   assert.equal(s.rxBytes,2);assert.equal(s.txQueuedBytes,0)
   await t.reconnect();assert.notEqual(t.session,s);assert.equal(t.session.rxBytes,0);assert.equal(t.session.txQueuedBytes,0)
   s.write(Buffer.from('forbidden'));assert.equal(s.txQueuedBytes,0)
 }finally{await t.destroy()}
})


function enablePacedFixture (name) {
 const f=tabFixture(name),t=f.tab
 Object.assign(f.profile.options,{inputMode:null,inputNewlines:null,outputMode:null,scripts:[]})
 t.pacedSendEnabled=true;t.pacedIntervalMs=100;t.textPayload='first\nsecond\nthird';t.lineEnding='crlf'
 return f
}
async function untilPaced(predicate){for(let i=0;i<200;i++){if(predicate())return;await sleep(4)}throw Error('paced condition did not settle')}
test('paced text sends immutable exact UTF8/CRLF lines, finite interval, no duplicate clicks',async()=>{
 const f=enablePacedFixture('COM391'),t=f.tab;await t.initializeSession();const s=t.session
 try {
   t.textPayload='测试\nhello\r\n\nlast\n';const timestamps=[];const write=s.serial.write.bind(s.serial)
   s.serial.write=(...args)=>{timestamps.push(performance.now());return write(...args)}
   t.sendSerialPayload();assert.equal(t.pacedSending,true);t.sendSerialPayload();t.textPayload='must not send'
   await untilPaced(()=>!t.pacedSending);await untilPaced(()=>s.serial.port.recording.length===Buffer.byteLength('测试\r\nhello\r\n\r\nlast\r\n'))
   assert.deepEqual(s.serial.port.recording,Buffer.from('测试\r\nhello\r\n\r\nlast\r\n'))
   assert.equal(timestamps.length,4);assert.ok(timestamps.slice(1).every((x,i)=>x-timestamps[i]>=90),String(timestamps))
   assert.match(t.payloadStatus,/Queued 4 lines/);assert.equal(s.txQueuedBytes,s.serial.port.recording.length)
 }finally{await t.destroy()}
})
test('paced cancel then disconnect/reconnect never queues another line or replays',async()=>{
 const f=enablePacedFixture('COM392'),t=f.tab;await t.initializeSession();const s=t.session
 try {
   t.sendSerialPayload();await untilPaced(()=>s.serial.port.recording.length===7);t.cancelPacedSend();await sleep(150)
   assert.deepEqual(s.serial.port.recording,Buffer.from('first\r\n'));assert.match(t.payloadStatus,/Cancelled: 1\/3/)
   t.sendSerialPayload();await untilPaced(()=>s.serial.port.recording.length===14);await t.disconnect();await t.reconnect();await sleep(150)
   assert.deepEqual(s.serial.port.recording,Buffer.from('first\r\nfirst\r\n'));assert.equal(t.session.serial.port.recording.length,0);assert.equal(t.pacedSending,false)
 }finally{await t.destroy()}
})
test('paced mode stops immediately on browse, manual terminal input and baud change; no extra sends',async()=>{
 const f=enablePacedFixture('COM393'),t=f.tab;await t.initializeSession();const s=t.session
 try {
    t.sendSerialPayload();await untilPaced(()=>s.serial.port.recording.length===7);t.toggleLogBrowseMode();t.toggleLogBrowseMode();await sleep(150)
    assert.deepEqual(s.serial.port.recording,Buffer.from('first\r\n'))
    t.sendSerialPayload();await untilPaced(()=>s.serial.port.recording.length===14);t.sendInput('x');await sleep(150)
    assert.deepEqual(s.serial.port.recording,Buffer.from('first\r\nfirst\r\nx'))
    t.sendSerialPayload();await untilPaced(()=>s.serial.port.recording.length===22);await t.changeBaudRate();await sleep(150)
    assert.deepEqual(s.serial.port.recording,Buffer.from('first\r\nfirst\r\nxfirst\r\n'));assert.equal(s.serial.baudRate,9600)
 }finally{await t.destroy()}
})
test('paced queue backpressure stops after accepted line, never retries; invalid interval and plans transmit nothing',async()=>{
 const f=enablePacedFixture('COM394'),t=f.tab;await t.initializeSession();const s=t.session
 try {
   for(const v of [99,10001,100.5,NaN,null]){t.pacedIntervalMs=v;t.sendSerialPayload();assert.match(t.payloadError,/100 to 10000/);assert.equal(s.txQueuedBytes,0)}
   t.pacedIntervalMs=100;t.textPayload='x\n'.repeat(129);t.sendSerialPayload();assert.match(t.payloadError,/128 lines/)
   t.textPayload='中'.repeat(1400);t.sendSerialPayload();assert.match(t.payloadError,/4096/);assert.equal(s.txQueuedBytes,0)
   t.textPayload='first\nsecond';const write=s.serial.write.bind(s.serial);s.serial.write=(...args)=>{write(...args);return false};t.sendSerialPayload();await untilPaced(()=>s.serial.port.recording.length===7)
   assert.equal(t.pacedSending,false);assert.match(t.payloadStatus,/draining: 1\/2/);await sleep(150);assert.deepEqual(s.serial.port.recording,Buffer.from('first\r\n'))
 }finally{await t.destroy()}
})
test('paced plan preserves None delimiters, CR/LF overrides, final line and limits',()=>{
 const raw='a\r\nb\r\n\nc\rd';let plan=payload.splitPacedText(raw,'none');assert.equal(plan.ok,true);assert.equal(Buffer.concat(plan.frames).toString(),raw)
 plan=payload.splitPacedText('a\n\nb\n','cr');assert.deepEqual(plan.frames.map(x=>x.toString()),['a\r','\r','b\r'])
 assert.equal(payload.splitPacedText('x'.repeat(4096),'none').ok,true);assert.equal(payload.splitPacedText('x'.repeat(4096),'lf').ok,false)
 assert.equal(payload.splitPacedText('x\n'.repeat(128),'none').ok,true);assert.equal(payload.splitPacedText('x\n'.repeat(129),'none').ok,false)
})

test('paced XMODEM handoff and valid maximum interval cancel pending TX without protocol bytes before handshake',async()=>{
 const f=enablePacedFixture('COM395'),t=f.tab;await t.initializeSession();const s=t.session
 try {
   t.pacedIntervalMs=10000;t.sendSerialPayload();await untilPaced(()=>s.serial.port.recording.length===7)
   assert.equal(t.pacedSending,true);t.cancelPacedSend();assert.equal(t.pacedSending,false)
   t.pacedIntervalMs=100;t.sendSerialPayload();await untilPaced(()=>s.serial.port.recording.length===14)
   t.xmodemFile={name:'file.bin',size:1,arrayBuffer:async()=>Uint8Array.of(1).buffer}
   const transfer=t.startXmodem();await untilPaced(()=>s.isTransferActive);assert.equal(t.pacedSending,false)
   t.cancelXmodem();await transfer;await sleep(150)
   assert.deepEqual(s.serial.port.recording,Buffer.from('first\r\nfirst\r\n'))
 }finally{await t.destroy()}
})
