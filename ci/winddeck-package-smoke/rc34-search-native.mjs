import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'

// Real packaged xterm, actual SSH peer output, no injected renderer content.
export async function verifyRC34Search(cdp,{wait,click,key,command,status,control,connections,tx,exact,pane,focusS,launch,ready,dockTrustedClick,shot}){
 const prior=await connections(),priorTx=Object.fromEntries(await Promise.all(prior.map(async s=>[s,await tx(s)])))
 await click(launch('A'),2)
 const peer=await wait('fresh search cap synthetic A',async()=>{const d=(await connections()).filter(s=>!prior.includes(s));return d.length===1&&d[0].startsWith('A')?d[0]:null})
 await ready(peer);await focusS(peer)
 assert.equal(await cdp.eval(`(()=>{window.__wdCapPane=${pane(peer)};return !!window.__wdCapPane})()`),true)
 const rooted='window.__wdCapPane',child=sel=>`${rooted}?.querySelector(${JSON.stringify(sel)})`
 const base=await tx(peer),noTx=async()=>{assert.deepEqual(await connections(),[...prior,peer].sort());await exact(peer,base);for(const s of prior)await exact(s,priorTx[s])}
 await writeFile(control,'PAUSE_UTF8_'+peer)
 await wait('search cap peer pause',async()=>(await status()).sessions[peer].searchPaused)
 await writeFile(control,'RXVIEW_'+peer+'_bulk')
 await wait('real peer sent 1100 repeated prefix lines',async()=>(await status()).sessions[peer].events.includes('rxview-bulk-sent'),30000)
 const prefix='WD_REC_'+peer+'_bulk_'
 await wait('last unique text actually rendered',()=>cdp.eval(`${rooted}?.querySelector('.xterm-rows')?.textContent.includes(${JSON.stringify(prefix+'1099')})`),30000)
 await dockTrustedClick(child('.xterm-screen'),'real search peer terminal')
 await key('F','KeyF',70,10)
 const input=child('search-panel input.search-input'),regex=child('search-panel button[aria-label="Regular expression"]'),counter=child('search-panel .result-counter')
 const mark=`[...(${rooted}?.querySelectorAll('search-panel button')??[])].find(e=>e.textContent.trim()==='Mark')`
 const state=()=>cdp.eval(`(()=>{const input=${input},regex=${regex},counter=${counter};return input&&regex?{query:input.value,invalid:input.getAttribute('aria-invalid'),regex:regex.getAttribute('aria-pressed'),regexDisabled:regex.disabled,count:counter?.textContent.trim()??'',title:counter?.getAttribute('title')??'',focus:document.activeElement===input}:null})()`)
 const evidence={checkpoints:[]}
 const expect=async(label,predicate)=>{const v=await wait(label,async()=>{const s=await state();return s&&predicate(s)?s:null});evidence.checkpoints.push({label,...v});return v}
 const original=await expect('real Search autofocus',s=>s.focus)
 // The real result counter and two navigation buttons disappear briefly while
 // regex options reset the query, then return after the 250ms search debounce.
 // Reacquire only the same mounted input after the PRE-click movement guard;
 // never retry a dispatched or untrusted action, and never follow a new owner.
 const focusInput=async label=>{
  assert.equal(await cdp.eval(`(()=>{const e=${input};window.__wdCapSearchInput=e;return !!e&&e.isConnected})()`),true)
  const exactInput=`((${input})===window.__wdCapSearchInput?window.__wdCapSearchInput:null)`
  try{
   for(let i=0;i<5;i++){
    try{await dockTrustedClick(exactInput,label);assert.equal(await cdp.eval(`document.activeElement===${exactInput}`),true);return}
    catch(e){
     if(e?.message!=='Dock target moved during hover '+label||i===4)throw e
     assert.equal(await cdp.eval(`!!(${exactInput})`),true,'Search owner changed before a trusted click')
     evidence.inputHoverRetries??=[];evidence.inputHoverRetries.push({label,attempt:i+1})
     await new Promise(resolve=>setTimeout(resolve,150))
    }
   }
  }finally{await cdp.eval('delete window.__wdCapSearchInput')}
 }
 const setQuery=async value=>{if(!(await state()).focus)await focusInput('search exact focus');await key('a','KeyA',65,2);await key('Backspace','Backspace',8);await cdp.call('Input.insertText',{text:value});await expect('trusted exact query',s=>s.query===value&&s.focus)}
 const capped=s=>/^(–|\d+) \/ 1000\+$/.test(s.count)&&s.title.includes('At least 1000 matches')
 if(original.regex==='true')await dockTrustedClick(regex,'disable persisted regex before literal')
 await setQuery(prefix)
 await expect('literal lower-bound count',s=>s.regex==='false'&&capped(s))
 await dockTrustedClick(regex,'enable regex')
 await setQuery(prefix+'[0-9]{4}')
 await expect('actual regex lower-bound count',s=>s.regex==='true'&&capped(s))
 await setQuery('[')
 await expect('invalid regex clears stale counter',s=>s.invalid==='true'&&s.count==='Invalid regex'&&s.title==='Invalid regular expression')
 await key('ArrowDown','ArrowDown',40);await key('ArrowUp','ArrowUp',38)
 await expect('navigation does not revive stale results',s=>s.invalid==='true'&&s.count==='Invalid regex')
 await setQuery(prefix+'[0-9]{4}')
 await expect('repair restores valid result',s=>s.invalid!=='true'&&capped(s))
 await dockTrustedClick(mark,'enter literal Mark, preserve regex preference')
 await setQuery(prefix)
 await expect('Mark lower-bound count, regex disabled',s=>s.regexDisabled&&s.regex==='false'&&capped(s))
 await dockTrustedClick(mark,'leave Mark and restore prior ordinary pattern')
 await expect('ordinary query and regex restored',s=>!s.regexDisabled&&s.regex==='true'&&s.query===prefix+'[0-9]{4}'&&capped(s))
 if(original.regex==='false')await dockTrustedClick(regex,'restore original regex preference')
 await focusInput('focus exact local search before closing')
 await key('Escape','Escape',27)
 await wait('search closes on local escape and returns exact prior terminal',()=>cdp.eval(`!(${input})&&document.activeElement===${child('.xterm-helper-textarea')}`));await noTx()
 await shot('rc34-search-cap-recovery.png')
 await command('Close focused pane');await wait('synthetic search peer closed',async()=>(await status()).sessions[peer].closed)
 await exact(peer,base);for(const s of prior)await exact(s,priorTx[s])
 return {...evidence,pass:true,actualReceivedRecords:1100,literalCap:true,regexCap:true,markCap:true,invalidRecovery:true,restoredPreference:true,zeroTX:true}
}
