// Actual Angular/Pug regression: ancestor pointerdown must not recreate hotkey rows before mousedown.
// Local fixture only; no shell, remote transport, clipboard reads or physical device.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import pug from 'pug'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const executable=process.env.CHROMIUM_EXECUTABLE
assert.ok(executable,'Set CHROMIUM_EXECUTABLE')
const cls=(path,name)=> {
    const ast=ts.createSourceFile(path,read(path),ts.ScriptTarget.Latest,true)
    const c=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===name)
    assert.ok(c)
    return [c,ast]
}
const [rootClass,rootAst]=cls('tabby-core/src/components/appRoot.component.ts','AppRootComponent')
const pointerMethod=rootClass.members.find(x=>x.name?.getText(rootAst)==='closeWorkspaceSidebarOnContentPointer')?.getText(rootAst)
assert.ok(pointerMethod,'Expected the production ancestor pointerdown handler')
const appRootPug=read('tabby-core/src/components/appRoot.component.pug')
assert.match(appRootPug,/\.content\.main\.h-100\([\s\S]{0,350}\(pointerdown\)='closeWorkspaceSidebarOnContentPointer\(\$event\)'/)
const multiPath='tabby-settings/src/components/multiHotkeyInput.component'
const settingsPath='tabby-settings/src/components/hotkeySettingsTab.component'
const [multiClass,multiAst]=cls(multiPath+'.ts','MultiHotkeyInputComponent')
const [settingsClass,settingsAst]=cls(settingsPath+'.ts','HotkeySettingsTabComponent')
const actualMulti=multiClass.getText(multiAst).replace(/^@Component\([\s\S]*?\)\s*export class/, 'class')
    .replace('private ngbModal: NgbModal','@Inject(NgbModal) private ngbModal: NgbModal')
assert.match(actualMulti,/class MultiHotkeyInputComponent/)
const parentMethods=settingsClass.members.filter(m=>ts.isMethodDeclaration(m)&&['getHotkeys','setHotkeys','getAllDuplicateHotkeys','detectDuplicates','toHotkeyIdentifier'].includes(m.name?.getText(settingsAst)))
assert.equal(parentMethods.length,5)
const actualParent=parentMethods.map(m=>m.getText(settingsAst)).join('\n')
const parentPug=read(settingsPath+'.pug')
assert.match(parentPug,/\[hotkeys\]='getHotkeys\(hotkey.id\) \|\| \[\]'/)
assert.match(parentPug,/\(hotkeysChange\)='setHotkeys\(hotkey.id, \$event\)'/)
const multiTemplate=pug.render(read(multiPath+'.pug'),{doctype:'html'})
const entry=`
import 'zone.js';
import '@angular/compiler';
import {Component,Input,Output,EventEmitter,ChangeDetectionStrategy,Injectable,Inject,NgModule,enableProdMode} from '@angular/core';
import {BrowserModule} from '@angular/platform-browser';
import {platformBrowserDynamic} from '@angular/platform-browser-dynamic';
type Hotkey={strokes:string|string[],isDuplicate:boolean}
(window as any).saves=[]; (window as any).modals=[]; (window as any).events=[]; (window as any).terminalTX=[];
@Injectable() class ConfigService{
    store:any={hotkeys:{paste:JSON.parse(decodeURIComponent(location.hash.slice(1)||encodeURIComponent(JSON.stringify(['Ctrl-Shift-V','Shift-Insert']))))}}
    save(){(window as any).saves.push(JSON.parse(JSON.stringify(this.store.hotkeys.paste)))}
}
@Injectable() class NgbModal{
    open(_:any){
        const result=new Promise((resolve,reject)=>{(window as any).resolveModal=resolve;(window as any).rejectModal=reject});
        (window as any).modals.push('open'); return {result}
    }
}
class HotkeyInputModalComponent {}
@Component({selector:'multi-hotkey-input',template:${JSON.stringify(multiTemplate)},changeDetection:ChangeDetectionStrategy.OnPush,
styles:[':host{display:flex}.item,.body{display:flex;flex:none}.stroke{flex:none}.remove{padding:2px 8px}.add{padding:2px 8px;opacity:0}:host:hover .add{opacity:1}.add:first-child{opacity:1}.duplicate{color:red}']})
${actualMulti}
@Component({selector:'fixture-root',template:${JSON.stringify(`<div class="content main" (pointerdown)="closeWorkspaceSidebarOnContentPointer($event)"><multi-hotkey-input [hotkeys]="getHotkeys('paste') || []" (hotkeysChange)="setHotkeys('paste',$event)"></multi-hotkey-input><textarea class="terminal-adapter" (keydown)="terminalKey($event)"></textarea></div>`)}})
class Fixture{
    workspaceSidebarAutoHideActive=false; workspaceSidebarRevealed=false;
    blurWorkspaceSidebarFocus(){}
    terminalKey(e:KeyboardEvent){(window as any).terminalTX.push(e.key)}
    constructor(@Inject(ConfigService) public config:ConfigService){}
    allDuplicateHotkeys=this.getAllDuplicateHotkeys();
    ${pointerMethod}
    ${actualParent}
}
@NgModule({imports:[BrowserModule],declarations:[MultiHotkeyInputComponent,Fixture],providers:[ConfigService,NgbModal],bootstrap:[Fixture]}) class AppModule{}
enableProdMode();
platformBrowserDynamic().bootstrapModule(AppModule).then(()=>{
    const events=(window as any).events;
    let before:any;
    for(const type of ['pointerdown','mousedown','mouseup','click']) window.addEventListener(type,(e:any)=>{
        if(type==='pointerdown') before=e.target;
        events.push({type,trusted:e.isTrusted,tag:e.target.tagName,cls:e.target.className,beforeConnected:!!before?.isConnected,hit:document.elementFromPoint(e.clientX,e.clientY)?.className})
    },true);
    (window as any).ready=true
});
`
const scratch=mkdtempSync(join(tmpdir(),'winddeck-hotkey-pointer-'))
let browser
try{
    const entryJs=join(scratch,'entry.js'),bundle=join(scratch,'bundle.js')
    writeFileSync(entryJs,ts.transpileModule(entry,{compilerOptions:{target:ts.ScriptTarget.ES2016,module:ts.ModuleKind.ESNext,experimentalDecorators:true}}).outputText)
    await build({entryPoints:[entryJs],bundle:true,nodePaths:[join(root,'node_modules')],format:'iife',outfile:bundle})
    browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
    const errors=[]
    const make=async(initial)=>{
        const page=await browser.newPage({viewport:{width:1000,height:600}})
        page.on('pageerror',e=>errors.push(String(e)))
        await page.goto('about:blank#'+encodeURIComponent(JSON.stringify(initial)))
        await page.setContent('<fixture-root></fixture-root>')
        await page.addScriptTag({path:bundle})
        await page.waitForFunction(()=>window.ready===true)
        return page
    }
    const snap=page=>page.evaluate(()=>({events:window.events,saves:window.saves,modals:window.modals,terminalTX:window.terminalTX,items:[...document.querySelectorAll('.item')].map(e=>[...e.querySelectorAll('.stroke')].map(s=>s.textContent.trim()))}))
    const exactDown=(s,cls)=>{
        const d=s.events.filter(e=>e.type==='mousedown').at(-1)
        assert.ok(d&&d.trusted&&d.cls===cls&&d.beforeConnected,`Lost actual hotkey target: ${JSON.stringify(d)}`)
    }
    const p=await make(['Ctrl-Shift-V','Shift-Insert'])
    await p.locator('.remove').first().click({button:'right'})
    let s=await snap(p);exactDown(s,'remove');assert.deepEqual(s.saves,[]);assert.deepEqual(s.items,[['Ctrl-Shift-V'],['Shift-Insert']])
    await p.locator('.remove').first().click()
    s=await snap(p);exactDown(s,'remove');assert.deepEqual(s.saves,[['Shift-Insert']]);assert.deepEqual(s.items,[['Shift-Insert']]);assert.deepEqual(s.modals,[]);assert.deepEqual(s.terminalTX,[])
    await p.locator('.add').hover();await p.locator('.add').click()
    await p.waitForFunction(()=>window.modals.length===1)
    await p.evaluate(()=>window.resolveModal(['Ctrl-Shift-V']))
    await p.waitForFunction(()=>window.saves.length===2)
    s=await snap(p);assert.deepEqual(s.saves.at(-1),['Shift-Insert','Ctrl-Shift-V'])
    await p.locator('.body').first().click()
    await p.waitForFunction(()=>window.modals.length===2)
    await p.evaluate(()=>window.resolveModal(['Ctrl-K','Ctrl-C']))
    await p.waitForFunction(()=>window.saves.length===3)
    s=await snap(p);assert.deepEqual(s.saves.at(-1),[['Ctrl-K','Ctrl-C'],'Ctrl-Shift-V']);assert.deepEqual(s.terminalTX,[])
    await p.close()
    const q=await make(['Ctrl-Shift-V',['Ctrl-K','Ctrl-C'],'Ctrl-Shift-V'])
    assert.equal(await q.locator('.duplicate').count(),2)
    await q.locator('.remove').nth(2).click()
    s=await snap(q);exactDown(s,'remove');assert.deepEqual(s.saves,[['Ctrl-Shift-V',['Ctrl-K','Ctrl-C']]]);assert.deepEqual(s.items,[['Ctrl-Shift-V'],['Ctrl-K','Ctrl-C']]);assert.equal(await q.locator('.duplicate').count(),0)
    await q.locator('.remove').nth(1).click()
    s=await snap(q);exactDown(s,'remove');assert.deepEqual(s.saves.at(-1),['Ctrl-Shift-V']);assert.deepEqual(s.terminalTX,[]);assert.deepEqual(s.modals,[])
    await q.close()
    assert.deepEqual(errors,[])
    console.log('hotkey-pointer-reactivity: 6 actual trusted gestures; exact removal/edit/add/duplicates/multi-stroke, zero terminal input, zero page errors')
}finally{
    await browser?.close()
    rmSync(scratch,{recursive:true,force:true})
}
