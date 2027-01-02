import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
const source=p=>readFileSync(new URL('../src/components/'+p,import.meta.url),'utf8')
const code=['profileTreeOpenSessions.ts','profileTreeSearch.ts','workspaceAddress.ts','workspaceSessionNavigator.ts'].map(p=>source(p).replace(/^import.*$/gm,'').replace(/^export /gm,'')).join('\n')
const js=ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const {navigatorFolder,navigatorRows,navigatorScopeMatches,sameNavigatorRow,navigatorConnectAddress}=new Function(js+';return {navigatorFolder,navigatorRows,navigatorScopeMatches,sameNavigatorRow,navigatorConnectAddress}')()
const groups=[{id:'parent',name:'Lab'},{id:'a',name:'Room',parentGroupId:'parent'},{id:'b',name:'Room',parentGroupId:'parent'},{id:'other',name:'Other'}]
const a={id:'a1',type:'ssh',name:'Same',group:'a',options:{host:'a.local',port:22,password:'NOT-VISIBLE'}},b={id:'b1',type:'serial',name:'Same',group:'b',options:{port:'COM3'}},c={id:'c1',type:'ssh',name:'Same',group:'other',options:{host:'c.local',port:22}},bad={id:'dup',type:'ssh',name:'Duplicate',options:{host:'user:secret'}}
const t1={},t2={},t3={}
const saved=[a,b,c,bad,{...bad}];const live=[{tab:t1,title:'Same',profile:a,ordinal:'1/2',active:true},{tab:t2,title:'Same',profile:a,ordinal:'2/2',active:false},{tab:t3,title:'Quick',profile:{type:'serial',name:'Quick',options:{port:'COM4'}},ordinal:'',active:false}]
const resolve=p=>{const matches=saved.filter(x=>x.id===p.id);return matches.length===1&&matches[0].type===p.type?matches[0]:undefined}
const rows=()=>navigatorRows(groups,saved,live,resolve,p=>p!==c)
test('folder, sibling level, protocol, all scopes disambiguate same-name exact objects',()=>{
 const data=rows(),folder=navigatorFolder(groups,'a'),select=scope=>data.filter(x=>navigatorScopeMatches(x,scope,'ssh',folder))
 assert.deepEqual(select('folder').map(r=>r.identity),[t1,t2,a]);assert.deepEqual(select('level').map(r=>r.identity),[t1,t2,a,b])
 assert.deepEqual(select('protocol').map(r=>r.identity),[t1,t2,a,c]);assert.deepEqual(select('all').map(r=>r.identity),[t1,t2,t3,a,b,c])
 assert.equal(data.find(r=>r.identity===c).enabled,false);assert.equal(data.find(r=>r.identity===b).endpoint,'COM3')
 assert.equal(data.some(r=>r.title.includes('NOT-VISIBLE')||r.endpoint.includes('secret')),false)
 assert.deepEqual(data.slice(0,2).map(r=>r.ordinal),['1/2','2/2'])
})
test('stale group replacement, profile identity, endpoint/ordinal changes or deleted rows never substitute',()=>{
 const initial=rows();let fresh=rows();assert.ok(initial.every(r=>fresh.some(f=>sameNavigatorRow(r,f))))
 const old=initial[0];a.options.host='new.local';assert.equal(rows().some(r=>sameNavigatorRow(old,r)),false);a.options.host='a.local'
 const ga=groups[1];groups[1]={...ga};assert.equal(rows().some(r=>sameNavigatorRow(old,r)),false);groups[1]=ga
 live[0].ordinal='1/3';assert.equal(rows().some(r=>sameNavigatorRow(old,r)),false);live[0].ordinal='1/2'
 const before=saved[0];saved[0]={...before};assert.equal(rows().some(r=>sameNavigatorRow(old,r)),false);saved[0]=before
 const first=live.shift();assert.equal(rows().some(r=>sameNavigatorRow(old,r)),false);live.unshift(first)
})
test('invalid folder graph and unsaved/unknown profiles do not match folder or sibling scope',()=>{
 assert.equal(navigatorFolder([...groups,{id:'a',name:'Duplicate'}],'a'),undefined)
 assert.equal(navigatorFolder([{id:'a',parentGroupId:'b'},{id:'b',parentGroupId:'a'}],'a'),undefined)
 assert.equal(navigatorFolder([{id:'x',parentGroupId:'missing'}],'x'),undefined)
 const quick=rows().find(r=>r.identity===t3);assert.equal(navigatorScopeMatches(quick,'folder','serial',undefined),false)
 assert.equal(navigatorScopeMatches(quick,'protocol','serial',undefined),true)
})

test('same displayed saved rows get deterministic ordinals; invalid folder cannot locate',()=>{
 const clone={...a,id:'a2'};saved.push(clone)
 const invalid={...a,id:'invalid',group:'missing'};saved.push(invalid)
 const data=rows()
 assert.deepEqual(data.filter(r=>r.kind==='saved'&&(r.identity===a||r.identity===clone)).map(r=>r.ordinal),['1/2','2/2'])
 assert.equal(data.find(r=>r.identity===invalid).enabled,false)
 const before=data.find(r=>r.identity===invalid);invalid.group='another-missing'
 assert.equal(rows().some(r=>sameNavigatorRow(before,r)),false)
 saved.pop();saved.pop()
})

test('Connect eligibility exposes only exact enabled saved SSH endpoint and explicit valid port',()=>{
 const data=rows(),row=data.find(r=>r.kind==='saved'&&r.identity===a)
 assert.equal(navigatorConnectAddress(row),'ssh://a.local:22')
 assert.equal(navigatorConnectAddress(data.find(r=>r.kind==='live'&&r.identity===t1)),null)
 assert.equal(navigatorConnectAddress(data.find(r=>r.identity===b)),null)
 assert.equal(navigatorConnectAddress(data.find(r=>r.identity===c)),null)
 for(const port of [undefined,0,65536,1.5,NaN,'22']){
  const prior=a.options.port;a.options.port=port
  assert.equal(navigatorConnectAddress(rows().find(r=>r.kind==='saved'&&r.identity===a)),null);a.options.port=prior
 }
 for(const host of ['127.1','user:secret@host','host/path','host\nother','host:22','']){
  const prior=a.options.host;a.options.host=host
  assert.equal(navigatorConnectAddress(rows().find(r=>r.kind==='saved'&&r.identity===a)),null);a.options.host=prior
 }
 assert.equal(navigatorConnectAddress({...row,identity:{...a}}),null)
 assert.equal(navigatorConnectAddress({...row,profileKey:undefined}),null)
})
