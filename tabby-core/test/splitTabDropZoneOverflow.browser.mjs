// Actual production SplitContainer/layoutInternal, registered zone lifecycle,
// Sass and Chromium geometry. No native device or product binary involved.
// The DOM drag source below exercises zone activation/hit-testing, not CDK's
// full pointer-driven reorder; packaged CDK integration remains a separate gate.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import ts from 'typescript'
import * as sass from 'sass'
import { chromium } from 'playwright-core'
const root=fileURLToPath(new URL('../../',import.meta.url)), read=p=>readFileSync(resolve(root,'tabby-core/src/components',p),'utf8')
const ast=ts.createSourceFile('split.ts',read('splitTab.component.ts'),ts.ScriptTarget.Latest,true)
const split=ast.statements.find(s=>ts.isClassDeclaration(s)&&s.name.text==='SplitTabComponent')
const active=split.members.find(m=>m.name?.getText(ast)==='_tabDragActive')
assert.match(active.getText(ast),/@HostBinding\('class\.tab-drag-active'\)/)
const ctor=split.members.find(ts.isConstructorDeclaration), sub=ctor.body.statements.find(s=>s.getText(ast).includes('this.app.tabDragActive$'))
const layout=split.members.find(m=>m.name?.getText(ast)==='layoutInternal').getText(ast)
const container=ast.statements.find(s=>ts.isClassDeclaration(s)&&s.name.text==='SplitContainer').getText(ast).replace('export class','class')
const zone=read('splitTabDropZone.component.ts').split('export class ')[1].replace(/@(?:Input|Output)\(\)\s*/g,'').replace(/@HostBinding\('[^']+'\)\s*/g,'')
const css=(p,selector)=>sass.compileString(read(p)).css.replaceAll(':host',selector).replaceAll('::ng-deep ','')
let splitCss=css('splitTab.component.scss','split-tab')
if(process.env.EXPECT_OLD_OVERFLOW)splitCss=splitCss.replace(/split-tab:not\(\.tab-drag-active\)\s*\{[^}]*\}/,'')
const zoneCss=css('splitTabDropZone.component.scss','split-tab-drop-zone')
const code=ts.transpileModule(`${container}
 class EventEmitter{};class SelfPositioningComponent {constructor(element){this.element=element}subscribeUntilDestroyed(obs,cb){obs.subscribe(cb)}setDimensions(x,y,w,h){Object.assign(this.element.style,{left:x+'%',top:y+'%',width:w+'%',height:h+'%'})}}
 class ${zone}
 class SplitFixture {
 constructor(){this.root=new SplitContainer();this._tabDragActive=false;this.app={tabDragActive$: {subscribe:cb=>{window.dragCallbacks.push(cb);cb(null)}}};${sub.getText(ast)};this.reset(false)}
 subscribeUntilDestroyed(obs,cb){obs.subscribe(cb)}getAllTabs(){return this.root.getAllTabs()}
 reset(two){this.root.children=two?[window.childA,window.childB]:[window.childA];this.root.ratios=two?[0.5,0.5]:[1];this.maximizedTab=null;this.render()}
 render(){for(const child of document.querySelectorAll('split-tab > split-tab-drop-zone'))child.remove();window.dragCallbacks.splice(1);this._dropZones=[];this._spanners=[];this.paneGeometries=new Map;this.viewRefs=new Map([[window.childA,{rootNodes:[document.querySelector('.pane-a')]}],[window.childB,{rootNodes:[document.querySelector('.pane-b')]}]]);document.querySelector('.pane-b').style.display=this.root.children.length===2?'block':'none';this.layoutInternal(this.root,0,0,100,100);this.zones=this._dropZones.map(d=>{const el=document.createElement('split-tab-drop-zone');el.innerHTML='<div class="cdk-drop-list"></div>';document.querySelector('split-tab').append(el);const z=new SplitTabDropZoneComponent(el,this.app);z.parent=this;z.dropZone=d;z.ngOnChanges();return z})}
 emit(v){window.dragCallbacks.forEach(cb=>cb(v));document.querySelector('split-tab').classList.toggle('tab-drag-active',this._tabDragActive);for(const z of this.zones)z.element.classList.toggle('active',z.isActive)}
 ${layout}
 }
 window.dragCallbacks=[];window.childA={};window.childB={};window.outsider={};window.fixture=new SplitFixture();
`,{compilerOptions:{target:ts.ScriptTarget.ES2022,experimentalDecorators:true}}).outputText
const html=`<!doctype html><style>html,body{margin:0;height:100%;overflow:hidden}header,footer{height:100px}.wrap{display:flex;height:calc(100vh - 200px)}aside{width:300px;background:#111;flex-shrink:0}tab-body{display:flex;flex:auto;overflow:hidden;position:relative;min-width:0}split-tab>*{box-sizing:border-box}.pane{background:#666}.pane-b{background:#777}${splitCss}\n${zoneCss}</style><header></header><div class="wrap"><aside></aside><tab-body><split-tab><div class="pane pane-a"></div><div class="pane pane-b"></div></split-tab></tab-body></div><footer></footer><script>${code}</script>`
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
const results=[]
try {for(const [width,height] of [[1280,762],[1024,762],[800,762],[800,600]]){
 const page=await browser.newPage({viewport:{width,height}}); const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent(html);await page.waitForFunction(()=>!!window.fixture)
 const measure=()=>page.evaluate(()=>{const b=document.querySelector('tab-body'),s=b.querySelector('split-tab'),r=()=>s.getBoundingClientRect().left;const before=r();b.scrollLeft=b.scrollWidth-b.clientWidth;const moved=r();const scrollLeft=b.scrollLeft;b.scrollLeft=0;return {client:b.clientWidth,scroll:b.scrollWidth,left:scrollLeft,moved:before-moved,mode:getComputedStyle(s).overflowX}})
 const idle=await measure()
 if(process.env.EXPECT_OLD_OVERFLOW){assert.equal(idle.scroll-idle.client,Math.round(idle.client*.05));assert.equal(idle.left,idle.moved);results.push({width,height,idle});await page.close();continue}
 assert.equal(idle.scroll,idle.client);assert.equal(idle.left,0);assert.equal(idle.mode,'clip')
 const hits=await page.evaluate(()=>{const f=window.fixture;f.emit(window.outsider);const br=document.querySelector('split-tab').getBoundingClientRect();return f.zones.filter(z=>z.dropZone.relativeTo===undefined).map(z=>{const d=z.dropZone,r=z.element.getBoundingClientRect(),x=(d.side==='t'||d.side==='b')?br.left+25:Math.max(br.left+8,Math.min(br.right-8,r.left+r.width/2)),y=Math.max(br.top+8,Math.min(br.bottom-8,r.top+r.height/2));const h=document.elementFromPoint(x,y);return{side:d.side,active:z.isActive,hit:h===z.element||z.element.contains(h),rect:[r.x,r.y,r.width,r.height]}})})
 assert.deepEqual(hits.map(x=>x.side),['l','t','r','b']);assert.ok(hits.every(x=>x.active&&x.hit),JSON.stringify(hits));assert.equal((await measure()).mode,'visible')
 await page.evaluate(()=>window.fixture.emit(null));assert.equal((await measure()).left,0)
 const across=await page.evaluate(()=>{const f=window.fixture;f.reset(true);f.emit(window.childA);const out=f.zones.map(z=>({active:z.isActive,side:z.dropZone.side,own:z.dropZone.relativeTo===window.childA,other:z.dropZone.relativeTo===window.childB})); f.emit(null);f.maximizedTab=window.childB;f.render();return{out,spanners:f._spanners.length,geometry:f.paneGeometries.get(window.childB)}})
 assert.ok(across.out.filter(x=>x.own).every(x=>!x.active));assert.ok(across.out.some(x=>x.other&&x.active));assert.equal(across.spanners,1);assert.deepEqual(across.geometry,{x:5,y:5,w:90,h:90});assert.equal((await measure()).left,0)
 assert.deepEqual(errors,[]);results.push({width,height,idle,hits,across});await page.close()
}}finally{await browser.close()}
console.log(JSON.stringify({pass:true,oldOverflow:!!process.env.EXPECT_OLD_OVERFLOW,results}))
