import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const source=read('../src/components/appRoot.component.ts'), tree=read('../src/components/profileTree.component.ts')
function methods(src,cls,names,label){const ast=ts.createSourceFile(cls+'.ts',src,ts.ScriptTarget.Latest,true),d=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)===cls)
 const a=d.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast));assert.equal(a.length,names.length)
 return ts.transpileModule('class '+label+'{'+a.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
}
const saved=ts.transpileModule(read('../src/components/profileTreeOpenSessions.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
const e={};new Function('exports',saved)(e)
const A=new Function('savedProfileKey',methods(source,'AppRootComponent',['workspaceSessionAddress','currentSavedWorkspaceProfile','canLocateWorkspaceSession','locateWorkspaceSession'],'Actual')+'return Actual')(e.savedProfileKey)
function fixture(){const a=new A(),p={id:'saved',type:'ssh',name:'Same',group:'nest',options:{password:'SECRET',host:'SECRET'}}
 a.profiles={resolveEditableProfile:(id,type)=>id===p.id&&type===p.type?p:undefined,resolveProfileGroupPath:()=>['Lab','Nested']}
 a.sessionStatus={title:'dynamic',protocol:'SSH'};a.currentConnectionTab={profile:{...p}};a.translate={instant:x=>x};a.showProfileSidebar=true;a.workspaceFocusLayout=false
 let loc=[];a.workspaceProfileTree={canRevealSavedProfile:()=>true,revealSavedProfile:(...args)=>loc.push(args)}
 return {a,p,loc}}
test('exact saved address shows protocol/group/name only, temporary tab has dynamic title only',()=>{const {a}=fixture();assert.equal(a.workspaceSessionAddress,'SSH / Lab / Nested / Same');a.currentConnectionTab={profile:{type:'ssh',isBuiltin:true}};assert.equal(a.workspaceSessionAddress,'SSH / dynamic');assert.equal(a.canLocateWorkspaceSession,false);a.locateWorkspaceSession();a.sessionStatus=null;assert.equal(a.workspaceSessionAddress,null)})
test('locate captures exact focused leaf and fails stale even for the same profile id',()=>{const {a,loc}=fixture();a.locateWorkspaceSession();assert.equal(loc.length,1);const [p,current]=loc[0];assert.equal(p.id,'saved');assert.equal(current(),true);a.currentConnectionTab={profile:{...a.currentConnectionTab.profile}};assert.equal(current(),false)})
test('hidden/focus/search disables locate, no new connection or profile save service',()=>{const {a,loc}=fixture();a.workspaceFocusLayout=true;a.locateWorkspaceSession();a.workspaceFocusLayout=false;a.showProfileSidebar=false;a.locateWorkspaceSession();a.showProfileSidebar=true;a.workspaceProfileTree.canRevealSavedProfile=()=>false;a.locateWorkspaceSession();assert.equal(loc.length,0);assert.doesNotMatch(methods(source,'AppRootComponent',['locateWorkspaceSession'],'Actual'),/launchProfile|\.save\(|writeProfile|openProtocol/)})
test('Pug compiles exact context and tree uses exact saved id/type, reveal does not focus/launch/save',()=>{for(const name of ['appRoot','profileTree']){const path='../src/components/'+name+'.component.pug';const p=parseTemplate(pug.render(read(path),{pretty:true,require:p=>readFileSync(new URL(p,new URL(path,import.meta.url)),'utf8')}),name);assert.deepEqual(p.errors??[],[])}
 assert.match(read('../src/components/profileTree.component.pug'),/data-saved-profile-id/);assert.match(read('../src/components/profileTree.component.pug'),/data-saved-profile-type/)
 const reveal=methods(tree,'ProfileTreeComponent',['revealSavedProfile'],'Actual');assert.match(reveal,/dataset.savedProfileId/);assert.match(reveal,/dataset.savedProfileType/);assert.match(reveal,/isCurrent\(\)/);assert.doesNotMatch(reveal,/\.focus\(|launchProfile|\.save\(|writeProfile/)
})
