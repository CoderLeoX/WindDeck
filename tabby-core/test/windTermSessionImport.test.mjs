import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
const source=p=>readFileSync(new URL('../src/components/'+p,import.meta.url),'utf8')
const code=['workspaceAddress.ts','windTermSessionImport.ts'].map(p=>source(p).replace(/^import.*$/gm,'').replace(/^export /gm,'')).join('\n')
const js=ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const {parseWindTermSessions,windTermImportContext,planWindTermImport,materializeWindTermImport,WINDTERM_IMPORT_MAX_BYTES}=new Function('uuidv4',js+';return {parseWindTermSessions,windTermImportContext,planWindTermImport,materializeWindTermImport,WINDTERM_IMPORT_MAX_BYTES}')(()=>crypto.randomUUID())
const S=(target='alice@Host.EXAMPLE',name='设备 A',group='研发/测试',extra={})=>({'session.protocol':'SSH','session.target':target,'session.port':2222,'session.label':name,'session.group':group,...extra})
const R=(target='COM192',name='串口',group='研发',extra={})=>({'session.protocol':'Serial','session.target':target,'session.label':name,'session.group':group,'serial.baudRate':115200,...extra})
const parse=(...rows)=>parseWindTermSessions(JSON.stringify(rows))
const context=(profiles=[],groups=[],providers=['ssh','serial'])=>windTermImportContext(profiles,groups,providers)
test('official session fields only: SSH/serial names Unicode, nested folders, explicit endpoint and default 8N1',()=>{
 const result=parse(S(),R(),S('server.local','ask-user','',{'session.port':22}),R('/dev/serial/by-id/usb-safe_123','Linux','',{'serial.dataBits':7,'serial.stopBits':2,'serial.parity':'Even','serial.flowControl':'RTS/CTS'}))
 assert.equal(result.total,4);assert.equal(result.issues.length,0)
 assert.deepEqual(result.rows[0],{row:1,type:'ssh',name:'设备 A',folders:['研发','测试'],endpoint:'alice@host.example:2222',options:{host:'host.example',port:2222,user:'alice'}})
 assert.deepEqual(result.rows[1].options,{port:'COM192',baudrate:115200,databits:8,stopbits:1,parity:'none',rtscts:false,xon:false,xoff:false,xany:false})
 assert.equal(result.rows[2].options.user,'');assert.equal(result.rows[3].options.rtscts,true);assert.equal(result.rows[3].options.parity,'even')
 assert.equal(parse(R('\\\\.\\COM6')).rows[0].options.port,'COM6')
 assert.equal(parse(R('COM192','default','',{'serial.baudRate':undefined})).rows[0].options.baudrate,9600)
})
test('JSON array/object-per-line and BOM, exact bounds and malformed UTF8 text surrogate/size refusal',()=>{
 assert.equal(parseWindTermSessions('\ufeff'+JSON.stringify(S())+'\n'+JSON.stringify(R())).rows.length,2)
 assert.equal(parseWindTermSessions('[]'),null);assert.equal(parseWindTermSessions('garbage'),null)
 assert.equal(parseWindTermSessions('['+JSON.stringify(S())+',]'),null)
 assert.equal(parseWindTermSessions(JSON.stringify(S())+'\nnot JSON'),null)
 assert.equal(parseWindTermSessions(JSON.stringify(Array.from({length:501},()=>S()))),null)
 assert.equal(parseWindTermSessions(' '.repeat(WINDTERM_IMPORT_MAX_BYTES+1)),null)
 assert.equal(parseWindTermSessions(JSON.stringify(S('a.local','测'.repeat(WINDTERM_IMPORT_MAX_BYTES/3|0)))),null)
 assert.equal(parseWindTermSessions(JSON.stringify(Array.from({length:500},()=>S()))).total,500)
 assert.equal(parse(S('a.local','bad\ud800')).rows.length,0)
})
test('credentials, embedded commands, hostile prototype fields and unknown metadata never survive parsing or materialization',()=>{
 const secret='DO-NOT-COPY',result=parse(S('alice@a.local','safe','',{'session.autoLogin':secret,'ssh.privateKey':secret,'process.arguments':secret,'session.logFilePath':secret,'proxyCommand':secret,options:{password:secret},metadata:JSON.parse('{"__proto__":{"polluted":true}}')}),JSON.parse('{"session.protocol":"SSH","session.target":"a.local","__proto__":{"polluted":true}}'))
 assert.equal(result.rows.length,1);assert.deepEqual(result.issues,[{row:2,reason:'invalid'}]);assert.equal({}.polluted,undefined);assert.ok(!JSON.stringify(result).includes(secret))
 const plan=planWindTermImport(result,context()),batch=materializeWindTermImport(plan,[])
 assert.ok(!JSON.stringify(batch).includes(secret));assert.equal(batch.profiles[0].options.password,null);assert.deepEqual(batch.profiles[0].options.privateKeys,[]);assert.deepEqual(batch.profiles[0].options.scripts,[])
 assert.equal(batch.profiles[0].options.proxyCommand,null);assert.equal(batch.profiles[0].options.recording.autoStart,false);assert.equal(batch.profiles[0].options.reuseSession,false)
})
test('reject ambiguous addresses, user env injection, invalid ports, unsafe serial paths and unsupported enum without guessing',()=>{
 const invalid=[...['user:pass@host','user@@host','http://host','0x7f.0.0.1','127.1','010.0.0.1','256.1.1.1','[::1]','$USER@host','-u@host','host:22','host\n'].map(t=>S(t)),
 ...[0,65536,-1,22.5,'22',null].map(port=>S('host','safe','',{'session.port':port})),
 ...['../../dev/ttyS0','/etc/passwd','\\\\server\\port','/dev/serial/by-id/../passwd','COM0','COM192:115200'].map(t=>R(t)),
 R('COM192','bad','',{'serial.baudRate':null}),R('COM192','bad','',{'serial.parity':'unknown'}),R('COM192','bad','',{'serial.flowControl':'Mystery'})]
 const result=parse(...invalid);assert.equal(result.rows.length,0);assert.equal(result.issues.length,invalid.length)
})
test('Unicode names are NFC but path traversal, bidi/control characters, malformed groups and isolated surrogates reject',()=>{
 const results=parse(S('host','Cafe\u0301','组/测试'),S('host','evil\u202e'),S('host','../bad'),S('host','evil','a/../b'),S('host','evil','/root'),S('host','evil','a\\b'),S('host','evil','a//b'),S('host','evil','a/b/c/d/e/f/g/h/i'))
 assert.equal(results.rows[0].name,'Café');assert.equal(results.rows.length,1);assert.equal(results.issues.length,7)
})
test('plan previews exact counts, conflicts and uniquely isolated existing root without reading any credentials',()=>{
 const p={id:'id',type:'ssh',name:'Existing',group:'other',options:{host:'a.local',port:2222,user:'alice'}}
 for(const key of ['password','privateKeys','scripts'])Object.defineProperty(p.options,key,{get(){throw Error('must not read '+key)}})
 const c=context([p],[{id:'root',name:'WINDTERM IMPORT'},{id:'root2',name:'WindTerm import (2)'},{id:'nested',name:'WindTerm import (3)',parentGroupId:'root'}],['ssh'])
 const raw=parse(S('alice@a.local','Existing','A'),S('alice@b.local','Name','A/Sub'),S('alice@c.local','name','a/sub'),S('alice@d.local','Other','a/sub'),R('COM192'),{'session.protocol':'Telnet'})
 const plan=planWindTermImport(raw,c)
 assert.equal(plan.rootName,'WindTerm import (3)');assert.equal(plan.total,6)
 assert.deepEqual(plan.rows.map(r=>[r.name,r.folders]),[['Name',['A','Sub']],['Other',['A','Sub']]])
 assert.deepEqual(plan.issues,[{row:1,reason:'existing'},{row:3,reason:'duplicate'},{row:5,reason:'unavailable'},{row:6,reason:'unsupported'}])
 const changed=context([p],[],['ssh']);assert.notEqual(changed.signature,c.signature)
})
test('detached batch creates exact one hierarchy, no overwrite/credential or auto action; duplicate IDs fail before publish',()=>{
 const raw=parse(S('u@a.local','Alpha','Lab/A'),R('COM192','Beta','Lab/A'),S('u@b.local','Gamma','Lab/B'))
 const plan=planWindTermImport(raw,context())
 let seq=0;const batch=materializeWindTermImport(plan,[],()=>String(++seq))
 assert.equal(batch.groups.length,4);assert.equal(batch.profiles.length,3)
 assert.deepEqual(batch.groups.map(g=>[g.name,g.parentGroupId]),[['WindTerm import',undefined],['Lab','1'],['A','2'],['B','2']])
 assert.equal(batch.profiles[0].group,batch.profiles[1].group);assert.notEqual(batch.profiles[2].group,batch.profiles[0].group)
 assert.deepEqual(batch.profiles[1].options.scripts,[]);assert.equal(batch.profiles[1].options.recording.autoStart,false)
 assert.equal(materializeWindTermImport(plan,['1'],()=> '1'),null)
 assert.equal(materializeWindTermImport(plan,[],()=> 'duplicate'),null)
 assert.equal(materializeWindTermImport({...plan,rows:[]},[]),null)
})

test('actual ConfigProxy keeps imported automation masks despite unsafe global defaults',async()=>{
 const src=readFileSync(new URL('../src/services/config.service.ts',import.meta.url),'utf8'),a=ts.createSourceFile('config.service.ts',src,ts.ScriptTarget.Latest,true)
 const members=a.statements.filter(n=>ts.isFunctionDeclaration(n)&&['isStructuralMember','isNonStructuralObjectMember'].includes(n.name?.text)||ts.isClassDeclaration(n)&&n.name?.text==='ConfigProxy')
 const actual=ts.transpileModule(members.map(n=>n.getText(a).replace(/^export /,'')).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
 const {isDeepStrictEqual}=await import('node:util')
 const Proxy=new Function('deepClone','deepEqual',actual+';return ConfigProxy')(structuredClone,isDeepStrictEqual)
 const batch=materializeWindTermImport(planWindTermImport(parse(S(),R()),context()),[])
 for(const p of batch.profiles){
  const proxy=new Proxy(p,{options:{auth:'publicKey',password:'GLOBAL-SECRET',privateKeys:['/unsafe/key'],scripts:['unsafe command'],proxyCommand:'unsafe proxy',forwardedPorts:['unsafe port'],recording:{autoStart:true,directory:'/unsafe/log'},...p.type==='serial'?{baudrate:1}:{}},behaviorOnSessionEnd:'reconnect'})
  assert.deepEqual(proxy.options.scripts,[]);assert.equal(proxy.options.recording.autoStart,false);assert.equal(proxy.options.recording.directory,'');assert.equal(proxy.behaviorOnSessionEnd,'keep')
  if(p.type==='ssh'){assert.equal(proxy.options.auth,null);assert.equal(proxy.options.password,null);assert.deepEqual(proxy.options.privateKeys,[]);assert.equal(proxy.options.proxyCommand,null);assert.deepEqual(proxy.options.forwardedPorts,[])}
 }
})
