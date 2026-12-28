import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'
import * as crypto from 'node:crypto'
import { selectNextAuthMethod, updateAuthPlanAfterFailure } from '../src/session/authMethodSelection.ts'

const src=readFileSync(new URL('../src/session/ssh.ts',import.meta.url),'utf8')
const extract=(start:string,end:string)=>{
    const a=src.indexOf(start),b=src.indexOf(end,a)
    assert.ok(a>=0&&b>a)
    return src.slice(a,b)
}
const methods=[
    extract('    async init ()','    private async populateStoredPasswordsForResolvedUsername'),
    extract('    private async populateStoredPasswordsForResolvedUsername','    private async getAgentConnectionSpec'),
    extract('    private async _handleAuth ()','    /**\n     * No implicit ~/.ssh scan'),
    extract('    private async tryApprovedLocalIdentity ()','    async addPortForward'),
    extract('    async loadPrivateKeyWithPassphraseMaybe ()'.replace(' ()',' ('),'    ref ()'),
]
class AuthenticatedSSHClient {}
class SSHClient {
    authCalls:any[]=[]
    result:any=new AuthenticatedSSHClient()
    noneMethods=['publickey','password']
    async authenticateNone(){return {remainingMethods:this.noneMethods}}
    async authenticateWithKeyPair(...a:any[]){this.authCalls.push(['key',...a]);return this.result}
    async authenticateWithAgent(...a:any[]){this.authCalls.push(['agent',...a]);return this.result}
    async authenticateWithPassword(...a:any[]){this.authCalls.push(['password',...a]);return this.result}
}
const parseCalls:any[]=[]
const russh={
    SSHClient,AuthenticatedSSHClient,
    KeyPair:{parse:async (key:string,passphrase?:string)=>{parseCalls.push([key,passphrase]);if(key==='encrypted'&&!passphrase)throw Error('Keys(KeyIsEncrypted)');return {approvedKey:true}}},
}
const Platform={Web:'web',Windows:'windows'}
const PlatformService={}
class PromptModalComponent {}
const colors={bgYellow:{yellow:{black:(s:string)=>s}}}
const authType=extract('function sshAuthTypeForMethod','export class KeyboardInteractivePrompt').replace('export class SSHIdentitySelectionCancelled','class SSHIdentitySelectionCancelled')
const make=new Function('russh','Platform','PlatformService','PromptModalComponent','colors','crypto','selectNextAuthMethod','updateAuthPlanAfterFailure',
    stripTypeScriptTypes(authType+'\nclass Fixture {\n'+methods.join('\n')+'\n}',{mode:'transform'})+'\nreturn Fixture')(russh,Platform,PlatformService,PromptModalComponent,colors,crypto,selectNextAuthMethod,updateAuthPlanAfterFailure)
const deferred=()=>{let resolve:any;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
function fixture(choice=0){
    const s=new make(),calls:any[]=[],bytes=new Uint8Array(Buffer.from('synthetic-private-key'))
    const keyStorage={loadPrivateKeyPassword:async()=>{calls.push('keyring-read');return null},deletePrivateKeyPassword:async()=>calls.push('keyring-delete'),savePrivateKeyPassword:()=>calls.push('keyring-write'),loadPassword:async()=>null}
    const file={getSize:()=>bytes.length,isCancelled:()=>false,readAll:async()=>{calls.push('read');return bytes},close:()=>calls.push('close')}
    const platform={showMessageBox:async (o:any)=>{calls.push(['prompt',o]);return {response:choice}},startUpload:async (o:any)=>{calls.push(['pick',o]);return[file]}}
    Object.assign(s,{
        ssh:new SSHClient(),profile:{options:{host:'synthetic.invalid',port:2222,auth:null,privateKeys:[]}},authUsername:'tester',destroyed:false,previouslyDisconnected:false,activePrivateKey:null,
        hostApp:{platform:'windows'},config:{store:{ssh:{verifyHostKeys:true}}},privateKeyImporters:[],injector:{get:()=>platform},passwordStorage:keyStorage,emitServiceMessage:(v:string)=>calls.push(['notice',v]),
        getAgentConnectionSpec:async()=>{calls.push('agent-spec');return {kind:'named-pipe',path:'synthetic-only'}},
        notifications:{error:()=>calls.push('notification')},translate:{instant:(x:string)=>x},
        ngbModal:{open:()=>({componentInstance:{},result:Promise.resolve({value:'synthetic-passphrase',remember:true})})},
        allAuthMethods:[],
    })
    return{s,calls,file,bytes,platform}
}
test('Automatic admission only with desktop, verified host-key policy and empty explicit key list; no local discovery',async()=>{
    for(const [auth,desktop,verify,admitted] of [[null,'windows',true,true],[null,'web',true,false],[null,'windows',false,false],['password','windows',true,false],['publicKey','windows',true,false]] as const){
        const f=fixture();f.s.profile.options.auth=auth;f.s.hostApp.platform=desktop;f.s.config.store.ssh.verifyHostKeys=verify
        await f.s.init()
        assert.equal(f.s.allAuthMethods.some((m:any)=>m.type==='offer-local-identity'),admitted)
        assert.deepEqual(f.calls,[])
    }
})
test('continue and cancel do not read local identities; exact target and default are shown',async()=>{
    for(const choice of [0,3]){
        const f=fixture(choice)
        assert.equal(await f.s.tryApprovedLocalIdentity(),choice===3?'cancel':null)
        const [kind,opts]=f.calls[0];assert.equal(kind,'prompt');assert.match(opts.detail,/tester@synthetic.invalid:2222/);assert.equal(opts.defaultId,0);assert.equal(opts.cancelId,3)
        assert.equal(f.calls.length,1);assert.deepEqual(f.s.ssh.authCalls,[])
    }
})
test('selected key is ephemeral: one picker, one authentication, closed handle, buffer wiped, no credential store',async()=>{
    const f=fixture(1);const before=parseCalls.length
    assert.ok(await f.s.tryApprovedLocalIdentity() instanceof AuthenticatedSSHClient)
    assert.equal(parseCalls.length,before+1);assert.deepEqual(parseCalls.at(-1),['synthetic-private-key',undefined])
    assert.deepEqual(f.s.ssh.authCalls,[['key','tester',{approvedKey:true},null]])
    assert.equal(f.calls.filter(x=>x==='close').length,1)
    assert.ok(f.bytes.every(x=>x===0));assert.equal(f.calls.some(x=>typeof x==='string'&&x.startsWith('keyring-')),false)
})
test('agent access occurs only after the explicit selection and uses the same target',async()=>{
    const f=fixture(2);assert.ok(await f.s.tryApprovedLocalIdentity() instanceof AuthenticatedSSHClient)
    assert.equal(f.calls.filter(x=>x==='agent-spec').length,1);assert.deepEqual(f.s.ssh.authCalls,[['agent','tester',{kind:'named-pipe',path:'synthetic-only'}]])
    assert.equal(f.calls.some(x=>Array.isArray(x)&&x[0]==='pick'),false)
})
test('cancelled/oversize/multiple selected files never authenticate and close all admitted handles',async()=>{
    for(const kind of ['cancel','oversize','multi'] as const){
        const f=fixture(1)
        if(kind==='cancel')f.platform.startUpload=async()=>[]
        if(kind==='oversize')f.file.getSize=()=>1024*1024+1
        if(kind==='multi')f.platform.startUpload=async()=>[f.file,f.file]
        assert.equal(await f.s.tryApprovedLocalIdentity(),kind==='oversize'?null:'cancel')
        assert.deepEqual(f.s.ssh.authCalls,[]);assert.equal(f.calls.includes('read'),false)
        assert.equal(f.calls.filter(x=>x==='close').length,kind==='cancel'?0:kind==='multi'?2:1)
    }
})
test('stale target while confirmation or picker is pending cannot access another identity or authenticate',async()=>{
    const f=fixture(1),choice=deferred();f.platform.showMessageBox=async()=>choice.promise
    const pending=f.s.tryApprovedLocalIdentity();f.s.profile.options.host='other.invalid';choice.resolve({response:1})
    assert.equal(await pending,'cancel');assert.deepEqual(f.calls,[]);assert.deepEqual(f.s.ssh.authCalls,[])
    const g=fixture(1),selection=deferred();g.platform.startUpload=async()=>selection.promise
    const opening=g.s.tryApprovedLocalIdentity();await Promise.resolve();await Promise.resolve();g.s.destroyed=true;selection.resolve([g.file])
    assert.equal(await opening,'cancel');assert.equal(g.calls.filter(x=>x==='close').length,1);assert.equal(g.calls.includes('read'),false)
})
test('one-time encrypted key never reads/writes a keyring even if mock prompt returns remember=true',async()=>{
    const f=fixture();let component:any
    f.s.ngbModal.open=()=>({componentInstance:component={},result:Promise.resolve({value:'synthetic-passphrase',remember:true})})
    await f.s.loadPrivateKeyWithPassphraseMaybe('encrypted',false)
    assert.equal(component.showRememberCheckbox,false)
    assert.equal(f.calls.some(x=>typeof x==='string'&&x.startsWith('keyring-')),false)
})
test('password-only server never offers local identities and explicit saved password retains priority',async()=>{
    const f=fixture();f.s.allAuthMethods=[{type:'offer-local-identity'},{type:'saved-password',password:'synthetic'}];f.s.ssh.noneMethods=['password']
    assert.ok(await f.s._handleAuth() instanceof AuthenticatedSSHClient);assert.deepEqual(f.s.ssh.authCalls,[['password','tester','synthetic']]);assert.equal(f.calls.some(x=>Array.isArray(x)&&x[0]==='prompt'),false)
    const g=fixture();await g.s.init();g.s.passwordStorage.loadPassword=async()=> 'synthetic';await g.s.populateStoredPasswordsForResolvedUsername()
    assert.ok(g.s.allAuthMethods.findIndex((x:any)=>x.type==='saved-password')<g.s.allAuthMethods.findIndex((x:any)=>x.type==='offer-local-identity'))
})

test('explicit cancel is a typed abort rather than another password attempt',async()=>{
    const f=fixture(3);f.s.allAuthMethods=[{type:'offer-local-identity'},{type:'saved-password',password:'synthetic'}]
    await assert.rejects(f.s._handleAuth(),/SSH identity selection cancelled/)
    assert.deepEqual(f.s.ssh.authCalls,[])
})
test('SSH tab treats typed selection cancellation as terminal for current initialization, not multiplex retry',()=>{
    const tab=readFileSync(new URL('../src/components/sshTab.component.ts',import.meta.url),'utf8')
    const method=tab.slice(tab.indexOf('private async initializeSSHSession ()'),tab.indexOf('async getRecoveryToken'))
    const first=method.indexOf('e instanceof SSHIdentitySelectionCancelled')
    assert.ok(first>0&&first<method.indexOf('initializeSessionMaybeMultiplex(generation, false)'))
    assert.match(method,/e instanceof SSHIdentitySelectionCancelled[\s\S]*?offerReconnection\(\)[\s\S]*?return/)
})

test('async file close is awaited before private key parsing; rejected close refuses authentication',async()=>{
    const f=fixture(1),closed=deferred();let closeStarted=false
    f.file.close=()=>{closeStarted=true;return closed.promise}
    const pending=f.s.tryApprovedLocalIdentity()
    while(!closeStarted)await Promise.resolve()
    assert.deepEqual(f.s.ssh.authCalls,[])
    closed.resolve(undefined);assert.ok(await pending instanceof AuthenticatedSSHClient)
    const g=fixture(1);g.file.close=async()=>{throw Error('close failure')}
    assert.equal(await g.s.tryApprovedLocalIdentity(),null)
    assert.deepEqual(g.s.ssh.authCalls,[]);assert.ok(g.bytes.every(x=>x===0))
})
