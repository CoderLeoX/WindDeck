// Exact packaged ordinary terminal input witness. Only an owned synthetic ASCII
// marker is sent through Chromium's real focused input path; no product hook,
// clipboard read, protocol negotiation or physical serial operation.
import assert from 'node:assert/strict'
const key='__wdNativeOrdinaryInputProbe'
const js=JSON.stringify
export async function performOrdinaryInputProbe(cdp,{kind='ssh',text,waitPeer}){
 assert.ok(kind==='ssh'||kind==='serial','Invalid terminal witness scope')
 assert.match(text,/^[A-Za-z0-9_-]{1,128}$/,'Only an isolated synthetic nonce may be inserted')
 assert.equal(typeof waitPeer,'function')
 const selector='tab-body.active '+kind+'-tab .xterm-helper-textarea'
 const armed=await cdp.eval(`(()=>{const candidates=[...document.querySelectorAll(${js(selector)})].filter(e=>e.isConnected&&e.getClientRects().length),el=candidates[0];if(candidates.length!==1||document.activeElement!==el||window[${js(key)}])return false;
 const events=[],types=['beforeinput','input','paste'],s={el,events,overflow:false};s.watch=v=>{if(events.length>=8){s.overflow=true;return}events.push({type:v.type,trusted:v.isTrusted,target:v.target===el,inputType:v.inputType??null,dataMatches:v.data===${js(text)}})};for(const t of types)el.addEventListener(t,s.watch,true);s.remove=()=>{for(const t of types)el.removeEventListener(t,s.watch,true)};window[${js(key)}]=s;return true})()`)
 assert.equal(armed,true,'No unique focused actual terminal textarea for ordinary input witness')
 let result,peerError,observed
 try{await cdp.call('Input.insertText',{text});result=await waitPeer()}
 catch(error){peerError=error}
 finally{
  try{observed=await cdp.eval(`(()=>{const s=window[${js(key)}];if(!s)return null;s.remove();delete window[${js(key)}];return {events:s.events,overflow:s.overflow,stillFocused:document.activeElement===s.el&&s.el.isConnected}})()`)}catch{}
 }
 const events=observed?.events??[],proof={kind,bytes:text.length,peerVerified:!!result,overflow:observed?.overflow??true,stillFocused:observed?.stillFocused??false,events}
 // Failure evidence is intentionally only event shape and booleans, not the
 // actual nonce, terminal contents, clipboard data or session credentials.
 console.error('WINDDECK_ORDINARY_INPUT_PROOF '+JSON.stringify(proof))
 if(peerError)throw peerError
 assert.ok(result,'Synthetic peer did not verify exact ordinary bytes')
 assert.ok(observed&&!observed.overflow&&observed.stillFocused,'Ordinary input witness lost exact focus or overflowed')
 const expected=e=>e.trusted===true&&e.target===true&&e.inputType==='insertText'&&e.dataMatches===true
 const inputs=events.filter(e=>e.type==='input'),before=events.filter(e=>e.type==='beforeinput')
 assert.equal(inputs.length,1,'Expected exactly one actual ordinary textarea input')
 assert.ok(expected(inputs[0]),'Ordinary textarea input was not the exact trusted nonce')
 assert.ok(before.length<=1&&before.every(expected),'Unexpected beforeinput witness')
 assert.ok(events.every(e=>e.type==='input'||e.type==='beforeinput'),'Ordinary nonce took clipboard/paste path')
 return {result,proof}
}
