// Actual production settings class/Pug and shared filename/timestamp compiler in Chromium Angular JIT.
import assert from 'node:assert/strict'
import { mkdtempSync,readFileSync,writeFileSync,rmSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import pug from 'pug'
import ts from 'typescript'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
const root=fileURLToPath(new URL('../../',import.meta.url)),read=p=>readFileSync(resolve(root,p),'utf8')
const compile=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,experimentalDecorators:true}}).outputText
const format=read('tabby-terminal/src/recording/dailySessionLog.ts')
const normalize=read('tabby-terminal/src/recording/serialRecording.ts')
const component=read('tabby-serial/src/components/serialLogSettings.component.ts').replace("templateUrl: './serialLogSettings.component.pug'",'standalone:true,imports:[CommonModule,FormsModule],template:'+JSON.stringify(pug.render(read('tabby-serial/src/components/serialLogSettings.component.pug'))))
const sshMethods=path=>{
    const ast=ts.createSourceFile(path,read(path),ts.ScriptTarget.Latest,true)
    const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text.startsWith('SSH'))
    return compile('export class Fixture { '+['logFilenameExample','timestampFormatValue','logTimestampExample'].map(n=>cls.members.find(m=>m.name?.getText(ast)===n).getText(ast)).join('\n')+' }')
}
const entry=`
import 'zone.js';import '@angular/compiler';import * as core from '@angular/core';import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';
const format={};new Function('exports',${JSON.stringify(compile(format.slice(format.indexOf('const pad='),format.indexOf('export function idleLogStatus'))))})(format);
const normalize={};new Function('exports','defaultTimestampFormat',${JSON.stringify(compile(normalize.slice(normalize.indexOf('export function normalizeSerialRecordingSettings'),normalize.indexOf('type Factory'))))})(normalize,format.defaultTimestampFormat)
class PlatformService{async pickDirectory(){return null}}
const classes={};new Function('exports','require','CommonModule','FormsModule',${JSON.stringify(compile(component))})(classes,(n)=>({'tabby-terminal':format,'@angular/core':core,'tabby-core':{PlatformService},'../serialRecording':normalize}[n]),CommonModule,FormsModule)
const Settings=classes.SerialLogSettingsComponent;Settings.ctorParameters=()=>[{type:PlatformService}]
function ssh(source){const exp={};new Function('exports','logFilenamePreview','logTimestampPreview','defaultTimestampFormat',source)(exp,format.logFilenamePreview,format.logTimestampPreview,format.defaultTimestampFormat);return new exp.Fixture}
const sshSaved=ssh(${JSON.stringify(sshMethods('tabby-ssh/src/components/sshProfileSettings.component.ts'))}),sshLive=ssh(${JSON.stringify(sshMethods('tabby-ssh/src/components/sshTab.component.ts'))})
class Fixture{constructor(){this.profileName='板卡%Y';this.endpoint='2001:db8::1:2222';this.settings={timestampText:true,timestampFormat:'[%n] %v'};this.tx=[];window.fixture=this}}
core.Component({selector:'fixture-app',standalone:true,imports:[Settings],providers:[PlatformService],template:'<serial-log-settings [settings]="settings" [profileName]="profileName" [endpoint]="endpoint" (settingsChange)="settings=$event"></serial-log-settings>'})(Fixture);
bootstrapApplication(Fixture).then(app=>{window.tick=()=>app.tick();window.sshSaved=sshSaved;window.sshLive=sshLive;window.format=format}).catch(console.error)
`
const tmp=mkdtempSync(join(tmpdir(),'winddeck-format-context-')),inFile=join(tmp,'entry.mjs'),out=join(tmp,'app.js')
writeFileSync(inFile,entry);await build({entryPoints:[inFile],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'silent'})
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><fixture-app></fixture-app><script src="/app.js"></script>')}})
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser
try{
    assert.ok(process.env.CHROMIUM_EXECUTABLE)
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
    const page=await browser.newPage(),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e)});page.on('console',m=>{if(m.type()==='error')console.error(m.text())});await page.goto('http://127.0.0.1:'+server.address().port)
    await page.waitForFunction(()=>!!window.tick,{},{timeout:5000})
    const preset='{port}_%Y-%m-%d_%H-%M-%S',suffix='_2026-12-30_12-34-56-0123456789abcdef-0001.raw'
    assert.equal(await page.getByLabel('Log file name pattern').inputValue(),'{profile}-{port}-{date}-{session}')
    assert.ok(await page.getByText('Example (sample date): [板卡%Y] Sample RX',{exact:true}).isVisible())
    await page.getByLabel('Log file name preset').selectOption({label:'Endpoint + date/time'})
    assert.equal(await page.getByLabel('Log file name pattern').inputValue(),preset)
    assert.ok(await page.getByText('Example (sample date/ID): 2001_db8__1_2222'+suffix,{exact:true}).isVisible())
    await page.evaluate(()=>{window.fixture.endpoint='/dev/ttyUSB0';window.fixture.profileName='卡:2';window.tick()})
    assert.ok(await page.getByText('Example (sample date/ID): _dev_ttyUSB0'+suffix,{exact:true}).isVisible())
    assert.ok(await page.getByText('Example (sample date): [卡_2] Sample RX',{exact:true}).isVisible())
    const ssh=await page.evaluate(({preset})=>{
        const profile={name:'板卡%Y',options:{host:'192.0.2.33',port:2222,user:'SECRET_USER',password:'SECRET_PASSWORD'}}
        for(const s of [window.sshSaved,window.sshLive]){s.profile=profile;s.recordingSettings={filenamePattern:preset,timestampFormat:'[%n] %v'}}
        window.sshLive.session={recordingEndpoint:'2001:db8::1:3333'}
        const report=[window.sshSaved.logFilenameExample,window.sshLive.logFilenameExample,window.sshLive.logTimestampExample]
        delete profile.options.port;report.push(window.sshSaved.logFilenameExample)
        return {report,tx:window.fixture.tx}
    },{preset})
    assert.deepEqual(ssh.report,['192.0.2.33_2222'+suffix,'2001_db8__1_3333'+suffix,'[板卡%Y] Sample RX','192.0.2.33_22'+suffix]);assert.deepEqual(ssh.tx,[])
    await page.getByLabel('Log file name pattern').fill('../%Y-%m-%d');assert.ok(await page.getByText(/^Example \(sample date\/ID\): Invalid:/).isVisible())
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({pass:true,serialContext:true,preset:true,sshSaved:true,sshLive:true,invalid:true,zeroTX:true,errors:0}))
}finally{await browser?.close();await new Promise(r=>server.close(r));rmSync(tmp,{recursive:true,force:true})}
