// Exact-package disposable Windows native verification; no real device access.
import assert from 'node:assert/strict'
import {randomBytes,createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {poll,delay,samePath} from './smoke-lib.mjs'
import {installBootstrapSerialPeer} from './serial-bootstrap-peer.mjs'
import {performOrdinaryInputProbe} from './ordinary-input-probe.mjs'
const js=JSON.stringify,key='__wdNativeBootstrapSerial',port='COM293'
const sha=b=>createHash('sha256').update(b).digest('hex')
export async function verifySerialOrdinaryBootstrap(cdp,{configFile,evidenceDir}){
 assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
 assert.match(dirname(configFile),/[\\/]data-winddeck$/i);assert.ok(samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")))
 assert.equal(await cdp.eval('document.querySelectorAll("serial-tab").length'),0)
 const initial=await readFile(configFile);assert.ok(!initial.includes(Buffer.from(port)),'Unexpected fixture port already in config')
 const nonce='WD_SERIAL_BOOT_'+randomBytes(8).toString('hex'),expected=Buffer.from(nonce),ready=Buffer.from('WD_SERIAL_BOOT_READY\r\n'),echo=Buffer.from('ECHO:'+nonce+'\r\n')
 const evidence={pass:false,syntheticNativeBoundary:true,physicalSerialOpenTested:false,physicalSerialRxTxTested:false,port,trustedClicks:[],expectedTXBytes:expected.length,expectedTXSHA256:sha(expected),expectedEchoBytes:echo.length,expectedEchoSHA256:sha(echo)}
 const wait=(label,fn,ms=15000)=>poll(fn,ms,100).catch(e=>{throw Error(label+': '+e.message)})
 const rpc=expr=>cdp.eval(`(()=>{const f=window[${js(key)}];if(!f)throw Error('Missing denied synthetic serial boundary');return ${expr}})()`)
 const peer=()=>rpc('f.snapshot()')
 async function click(expr,label){
  const probe=()=>cdp.eval(`(()=>{const a=(${expr}).filter(e=>e.isConnected&&!e.disabled&&e.getClientRects().length);if(a.length!==1)return null;const e=a[0];e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))return null;return {x,y}})()`)
  const equal=(a,b)=>a&&b&&Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1
  const point=await wait('stable '+label,async()=>{const a=await probe();if(!a)return false;await cdp.call('Input.dispatchMouseEvent',{...a,type:'mouseMoved',button:'none',buttons:0});await delay(120);const b=await probe();await delay(80);const c=await probe();return equal(a,b)&&equal(b,c)?c:false})
  assert.equal(await cdp.eval(`(()=>{const a=(${expr}).filter(e=>e.isConnected&&!e.disabled&&e.getClientRects().length);if(a.length!==1||!a[0].contains(document.elementFromPoint(${point.x},${point.y})))return false;window.__wdSerialBootClick=null;a[0].addEventListener('click',e=>window.__wdSerialBootClick={trusted:e.isTrusted,target:a[0].contains(e.target),button:e.button},{capture:true,once:true});return true})()`),true)
  await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',buttons:1,clickCount:1});await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  const witness=await wait('real click '+label,()=>cdp.eval('window.__wdSerialBootClick'));assert.deepEqual(witness,{trusted:true,target:true,button:0});evidence.trustedClicks.push({label,...witness})
 }
 const buttons=(selector,text)=>`[...document.querySelectorAll(${js(selector)})].filter(e=>e.textContent.trim()===${js(text)})`
 const row=`[...document.querySelectorAll('selector-modal a.list-group-item')].filter(e=>e.querySelector('.description')?.textContent.trim().toUpperCase()===${js(port)}&&e.querySelector('.title')?.textContent.includes('WD ordinary bootstrap synthetic peer'))`
 const rendered=text=>cdp.eval(`(()=>{const r=document.querySelector('tab-body.active serial-tab .xterm-rows');return !!r?.getClientRects().length&&r.textContent.includes(${js(text)})})()`)
 try{
  assert.equal(await cdp.eval('('+installBootstrapSerialPeer.toString()+')('+[key,port,[...expected],[...ready],[...echo]].map(js).join(',')+')'),true)
  await click(buttons('.workspace-toolbar button.workspace-action','Serial'),'open native serial selector');await wait('synthetic enumeration',async()=> (await peer()).listCalls>0)
  await click(row,'choose exact built-in synthetic COM293 row')
  await wait('actual baud dialog',()=>cdp.eval(`!!document.querySelector('selector-modal input[placeholder="Baud rate"]')`));await click(buttons('selector-modal a.list-group-item .title','115200'),'explicit 115200 baud')
  await wait('one actual synthetic open',async()=>{const s=await peer();return s.active&&s.opens.length===1&&s.opens[0]})
  assert.deepEqual((await peer()).opens,[{path:port,baudRate:115200,dataBits:8,stopBits:1,parity:'none'}]);assert.deepEqual((await peer()).tx,[])
  await rpc('(f.startReady(),true)');await wait('synthetic native ready rendered',()=>rendered('WD_SERIAL_BOOT_READY'));assert.equal(await rendered('ECHO:'+nonce),false)
  await click("[...document.querySelectorAll('tab-body.active serial-tab .xterm-screen')]",'focus exact actual terminal')
  await wait('active exact terminal input focus',()=>cdp.eval(`(()=>{const e=document.querySelector('tab-body.active serial-tab .xterm-helper-textarea');return !!e&&document.activeElement===e&&document.hasFocus()})()`));await rpc('(f.arm(),true)')
  const {result,proof}=await performOrdinaryInputProbe(cdp,{kind:'serial',text:nonce,waitPeer:()=>wait('exact ordinary native TX and synthetic peer echo',async()=>{const s=await peer();assert.deepEqual(s.faults,[]);return s.echoSent&&Buffer.from(s.tx).equals(expected)?s:null})})
  assert.ok(proof&&result);await wait('actual synthetic peer echo rendered',()=>rendered('ECHO:'+nonce));await delay(250)
  const s=await peer();assert.equal(s.echoSent,true);assert.deepEqual(s.faults,[]);assert.ok(Buffer.from(s.tx).equals(expected));assert.ok(Buffer.from(s.rxDelivered).equals(Buffer.concat([ready,echo])));assert.equal(s.writes.reduce((a,b)=>a+b,0),expected.length)
  evidence.inputProof=proof;evidence.txBytes=s.tx.length;evidence.txSHA256=sha(Buffer.from(s.tx));evidence.echoBytes=echo.length;evidence.echoSHA256=sha(Buffer.from(s.rxDelivered).subarray(ready.length));evidence.writeSizes=s.writes;evidence.renderedEcho=true;evidence.noExtraTX=true;evidence.exactNativeEcho=true
  await click(buttons('serial-tab terminal-toolbar button','Disconnect'),'close exact synthetic port');await wait('native close and release',async()=>{const s=await peer();return !s.active&&s.closes===1})
  await click(buttons('tab-header.active .buttons button','×'),'close completed synthetic serial tab');await wait('serial tab removed',()=>cdp.eval('document.querySelectorAll("serial-tab").length===0'))
  const end=await peer();assert.deepEqual(end.tx,[...expected]);assert.equal(end.closes,1);assert.equal(end.opens.length,1);assert.deepEqual(end.faults,[]);await rpc('(f.dispose(),true)')
  assert.equal(await cdp.eval(`!window[${js(key)}]`),true);assert.ok((await readFile(configFile)).equals(initial),'Bootstrap changed saved configuration')
  evidence.opens=end.opens;evidence.closedReleased=true;evidence.nativeBindingRestored=true;evidence.configUnchanged=true;evidence.pass=true;return evidence
 }catch(e){evidence.failure=String(e?.message??e).replaceAll(nonce,'[fixture-redacted]').slice(0,400);try{const s=await peer();evidence.failedPeer={opens:s.opens,closes:s.closes,active:s.active,txBytes:s.tx.length,txSHA256:sha(Buffer.from(s.tx)),rxBytes:s.rxDelivered.length,faults:s.faults}}catch{};throw e}
 finally{if(evidenceDir)await writeFile(join(evidenceDir,'native-serial-ordinary-bootstrap.json'),JSON.stringify(evidence,null,2))}
}
