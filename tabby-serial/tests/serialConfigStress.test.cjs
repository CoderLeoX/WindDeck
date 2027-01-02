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
// Load the real upstream TerminalStreamProcessor with the real Node readline.
class RealMiddleware {
 constructor(){this.outputToSession=new Subject;this.outputToTerminal=new Subject}
 get outputToTerminal$(){return {pipe:()=>({subscribe(){}})}}
 close(){this.outputToSession.complete();this.outputToTerminal.complete()}
}
const streamFile=resolve(__dirname,'../../tabby-terminal/src/middleware/streamProcessing.ts')
// __dirname is tabby-serial/tests; sibling package is one extra parent.
const streamPath=resolve(__dirname,'../../tabby-terminal/src/middleware/streamProcessing.ts')
const compiled=ts.transpileModule(readFileSync(streamPath,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText
const realMod={exports:{}},realRequire=createRequire(streamPath)
const streamStubs={'hexer':()=>'', 'buffer-replace':(x)=>x, 'ansi-colors':{gray:x=>x},'binstring':x=>Buffer.from(x,'hex'),'rxjs':{interval:()=>null,debounce:()=>null},'../api/middleware':{SessionMiddleware:RealMiddleware}}
new Function('require','module','exports',compiled)(n=>streamStubs[n]??realRequire(n),realMod,realMod.exports)
const {TerminalStreamProcessor}=realMod.exports
stubs['tabby-terminal'].TerminalStreamProcessor=TerminalStreamProcessor
const {SerialSession}=load('api.ts',{'./services/windowsBinding':windows,'./serialPayload':payload,'./xmodemSession':controller})
function fake({close=()=>Promise.resolve(),open=()=>Promise.resolve(),vendor='1a86',product='7523',path='COM1',listGate}={}){const log=[];const binding=guardWindowsBinding({async list(){if(listGate)await listGate.promise;return [{path,vendorId:vendor,productId:product}]},async open(opts){log.push(['open',opts]);await open();return {isOpen:true,id:opts.path,async close(){log.push(['close']);this.isOpen=false;await close()},getId(){return this.id}}}});return {binding,log}}
function fixture(name,{openGate,closeGate,closeError,noPort,updateGate,updateError,drainGate,drainHook}={}){MockBinding.createPort(name,{echo:false,record:true,vendorId:'1a86',productId:'7523'});const events=[],messages=[];const raw={list:()=>MockBinding.list(),async open(options){events.push('native open start');if(openGate)await openGate.promise;const port=await MockBinding.open(options);events.push('native open done');const drain=port.drain.bind(port);port.drain=async()=>{if(drainGate)await drainGate.promise;if(drainHook)await drainHook();return drain()};const update=port.update.bind(port);port.update=async opts=>{if(updateGate)await updateGate.promise;if(updateError)throw updateError;return update(opts)};const original=port.close.bind(port);port.close=async()=>{events.push('native close start');if(closeGate)await closeGate.promise;if(closeError)throw closeError;await original();events.push('native close done')};return port}};const binding=guardWindowsBinding(raw),services=new Map([[LogService,{create:()=>({info(){}})}],[NgZone,{run:cb=>cb()}],[NotificationsService,{error:msg=>messages.push(msg)}],[SerialService,{detectBinding:()=>binding,listPorts:async()=>[]}]]);const profile={options:{port:noPort?'':name,baudrate:115200,databits:8,stopbits:1,parity:'none',rtscts:false,xon:false,xoff:false,xany:false,input:{}}};const injector={get:x=>services.get(x)};return {session:()=>new SerialSession(injector,{options:{...profile.options}}),events,messages,injector,profile}}
class ConnectableComponent{static styles=[];constructor(injector){this.injector=injector;this.hostApp={platform:'Windows'};this.frontend={resetTerminalModes(){},clear(){}};this.translate={instant:x=>x};this.size={columns:80,rows:24};this.writes=[];this.notifications={error:m=>this.writes.push(m),notice:m=>this.writes.push(m)};this.zone={run:cb=>cb()};this.platform={showMessageBox:async()=>({response:0})}}getClosePreparationChildren(){return null}async canClose(){return true}get topmostParent(){return this.parent??null}async initializeSession(){this.isDisconnectedByHand=false;this.reconnectOffered=false}async trackWorkspaceConnectionInitialization(initialize){await initialize()}setSession(s){this.sub?.unsubscribe();this.session=s;this.sub=s?.destroyed$.subscribe(()=>this.onSessionDestroyed())}onSessionDestroyed(){this.setSession(null)}startSpinner(){this.spinning=true}stopSpinner(){this.spinning=false}offerReconnection(){this.reconnectOffered=true}write(m){this.writes.push(m)}async destroy(){this.frontend=undefined;await this.session?.destroy()}}
const logCore=load('../../tabby-terminal/src/recording/dailySessionLog.ts'), recordingCore=load('../../tabby-terminal/src/recording/serialRecording.ts',{'./dailySessionLog':logCore})
const identity=x=>x
const logFixtures=require('./serialTabRecordingFixture.cjs')(load,{logCore,recordingCore,deadline,Dummy,identity})
const {SerialTabComponent}=load('components/serialTab.component.ts',{'@biesbjerg/ngx-translate-extract-marker':{marker:identity},'ansi-colors':{black:{bgRed:identity,bgWhite:identity},red:identity},'@angular/core':logFixtures.angular,'tabby-core':{Platform:{Windows:'Windows'},ProfilesService,SelectorService:Dummy},'tabby-terminal':{ConnectableTerminalTabComponent:ConnectableComponent,BaseTerminalTabComponent:ConnectableComponent,...logFixtures.terminal},'./serialRecordingPanel.component':logFixtures.panel,'../api':{SerialSession,BAUD_RATES:[9600,115200]},'../serialPayload':payload,'../serialRecording':recordingCore,'../services/serial.service':{SerialService},'../services/ch340Recovery':recovery,'../services/serialDeadline':deadline,'./serialTab.component.pug':''})
function tabFixture(name,config){const f=fixture(name,config);const injector={get:s=>s===ProfilesService?{refreshConfigProxyForProfile:x=>x}:f.injector.get(s)};const tab=new SerialTabComponent(injector,{show:async()=>9600});tab.profile=f.profile;return {...f,tab}}
async function until(predicate){for(let n=0;n<100;n++){if(predicate())return;await sleep(2)}throw Error('condition not met')}
const {SOH,EOT,ACK,NAK,CAN,CRC_REQUEST}=sender

test('fractional configured baud should reject rather than silently open at truncated speed',async()=>{
 const invalid=[9600.5,true,[9600],{},'9600.5','1e4','0x2580',null,Infinity]
 for(let i=0;i<invalid.length;i++){const f=fixture('COM91INVALID'+i),s=f.session();s.profile.options.baudrate=invalid[i]
 try {await assert.rejects(s.start(),/baud rate/i);assert.deepEqual(f.events,[])} finally {await s.destroy()}}
})
test('noninteger native baud update should reject before changing wire configuration',async()=>{
 const f=fixture('COM912'),s=f.session();await s.start()
 try {await assert.rejects(s.updateBaudRate(9600.5),/baud rate/i);assert.equal(s.serial.baudRate,115200)} finally{await s.destroy()}
})
test('mutable profile cannot authorize XMODEM on a live 7-bit serial connection',async()=>{
 const f=fixture('COM913'),s=f.session();s.profile.options.databits=7;await s.start()
 try {assert.equal(s.serial.settings.dataBits,7);s.profile.options.databits=8;const result=s.sendXmodem(Buffer.from([0,255]),()=>{});const rejection=assert.rejects(result,/8 data bits/);await tick();if(s.isTransferActive)s.cancelXmodem();await rejection} finally{await s.destroy()}
})
test('mutable profile cannot authorize XMODEM on live software-flow-control connection',async()=>{
 const f=fixture('COM914'),s=f.session();s.profile.options.xon=true;await s.start()
 try {assert.equal(s.serial.settings.xon,true);s.profile.options.xon=false;const result=s.sendXmodem(Buffer.from([0,255]),()=>{});const rejection=assert.rejects(result,/software flow control/);await tick();if(s.isTransferActive)s.cancelXmodem();await rejection} finally{await s.destroy()}
})
test('Windows canonical COM aliases block competing open and native recovery while occupied',async()=>{
 const a=fixture('COM915'),s=a.session();await s.start();const b=fake({path:'COM915'})
 try {await assert.rejects(b.binding.open({path:'\\\\.\\com915'}),/already open or closing/);await assert.rejects(recoverCH340(b.binding,{path:'com915',baudRate:115200},()=>true),/already open or closing/);assert.deepEqual(b.log,[])} finally{await s.destroy()}
 const h=await b.binding.open({path:'\\\\.\\com915'});await h.close()
})
test('change selector resolving after reconnect does not mutate new generation',async()=>{
 const f=tabFixture('COM916'),t=f.tab;await t.initializeSession();const old=t.session,d=deferred();t.selector.show=()=>d.promise
 const pending=t.changeBaudRate();await t.reconnect();try{d.resolve(9600);await pending;assert.equal(t.profile.options.baudrate,115200);assert.equal(t.session.serial.baudRate,115200);assert.equal(old.serial.isOpen,false)}finally{await t.destroy()}
})

test('valid live 8bit connection remains eligible after editing future profile to 7bit or XON',async()=>{
 const f=fixture('COM917'),s=f.session();await s.start();s.profile.options.databits=7;s.profile.options.xon=true
 try{const transfer=s.sendXmodem(Buffer.from([1]),()=>{});void transfer.catch(()=>{});assert.equal(s.isTransferActive,true);s.cancelXmodem();assert.equal((await transfer).status,'cancelled')}finally{await s.destroy()}
})
test('actual login-script/readline setup cannot become eligible merely by clearing editable profile',async()=>{
 const f=fixture('COM918');f.profile.options.inputMode='readline';f.profile.options.scripts=[{send:'test'}];const s=f.session();await s.start();s.profile.options.inputMode=null;s.profile.options.scripts=[]
 try{const transfer=s.sendXmodem(Buffer.from([1]),()=>{});const rejection=assert.rejects(transfer,/readline mode or login scripts/);await tick();if(s.isTransferActive)s.cancelXmodem();await rejection}finally{await s.destroy()}
})
test('active stream processor with raw initial profile rejects if actual profile changes to readline',async()=>{
 const f=fixture('COM919'),s=f.session();await s.start();await sleep(5)
 const actual=s.middleware.find(x=>x instanceof TerminalStreamProcessor);assert.ok(actual)
 const wire=[];actual.outputToSession.subscribe(b=>wire.push(b.toString()))
 actual.feedFromTerminal(Buffer.from('a'));assert.deepEqual(wire,['a'])
 s.profile.options.inputMode='readline';actual.feedFromTerminal(Buffer.from('b'));await tick();assert.deepEqual(wire,['a'])
 actual.feedFromTerminal(Buffer.from('\n'));await tick();assert.deepEqual(wire,['a','b\n'])

 try{const p=s.sendXmodem(Uint8Array.of(1),()=>{});const rejection=assert.rejects(p,/readline mode/);await tick();if(s.isTransferActive)s.cancelXmodem();await rejection}finally{await s.destroy()}
})
for(const [n,flag] of [[920,'xoff'],[921,'xany']])test('live '+flag+' cannot be bypassed by editing profile',async()=>{
 const f=fixture('COM'+n);f.profile.options[flag]=true;const s=f.session();await s.start();s.profile.options[flag]=false
 try{const p=s.sendXmodem(Uint8Array.of(1),()=>{});const rejection=assert.rejects(p,/software flow control/);await tick();if(s.isTransferActive)s.cancelXmodem();await rejection}finally{await s.destroy()}
})
test('valid positive custom baud native callback updates actual setting',async()=>{
 const f=fixture('COM922'),s=f.session();s.profile.options.baudrate=12345;await s.start()
 try{assert.equal(s.serial.settings.baudRate,12345);await s.updateBaudRate(67890);assert.equal(s.serial.settings.baudRate,67890)}finally{await s.destroy()}
 const legacy=fixture('COM923').session();legacy.profile.options.baudrate=' 9600 ';await legacy.start();try{assert.equal(legacy.serial.baudRate,9600)}finally{await legacy.destroy()}
})
