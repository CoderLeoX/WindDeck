import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { delay } from './smoke-lib.mjs'

// Disposable Windows Actions only. Called inside the existing COM293 synthetic
// boundary, after all protocol operations and while no receive/transfer is active.
// Never open/list any physical port or use a user clipboard.
export async function verifyIntelligentCtrlCNative(cdp,{fixture,stats,wait,click,run,evidenceDir,draftSafety}) {
    assert.equal(process.platform,'win32')
    assert.equal(process.env.GITHUB_ACTIONS,'true')
    assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
    assert.ok(draftSafety?.pass&&draftSafety.zeroTX,'Prior actual local draft Ctrl+C safety gate required')
    const marker='WD_CTRLC_SELECTED_TEXT_9135'
    const prior=await stats(cdp)
    assert.ok(prior.active&&!prior.manualActive)
    assert.deepEqual(prior.faults,[]);assert.deepEqual(prior.unexpectedTx,[])
    assert.equal(prior.opens.at(-1).path,'COM293')
    const evidence={pass:false,syntheticCOM:'COM293',physicalSerial:false,trustedMouse:false,selectedHeldZeroTX:false,noSelectionHeldExactlyOnce:false,freshAfterReleaseExactlyOnce:false,localDraftZeroTX:true}
    const clipboard=async(action,text='')=>{
        const b64=Buffer.from(text).toString('base64')
        const commands={set:"$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+b64+"'));[Windows.Forms.Clipboard]::SetText($s)",get:'$s=[Windows.Forms.Clipboard]::GetText();[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($s))',clear:'[Windows.Forms.Clipboard]::Clear()'}
        const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;"+commands[action]],{windowsHide:true,timeout:10000})
        return action==='get'?Buffer.from(stdout.trim(),'base64').toString('utf8'):null
    }
    const state=()=>cdp.eval(`(()=>{const t=document.querySelector('serial-tab .xterm'),screen=t?.querySelector('.xterm-screen'),helper=t?.querySelector('.xterm-helper-textarea'),selection=t?.querySelector('.xterm-selection');return {focused:!!helper&&document.activeElement===helper,selection:!!selection&&[...selection.children].some(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0),panels:document.querySelectorAll('serial-tab .serial-payload-panel').length,screen:!!screen?.getClientRects().length}})()`)
    const noUnexpected=async(label)=>{
        const s=await stats(cdp)
        assert.equal(s.active,true,label);assert.deepEqual(s.faults,[],label);assert.deepEqual(s.unexpectedTx,[],label)
        assert.deepEqual(s.opens,prior.opens);assert.deepEqual(s.transfers,prior.transfers)
        return s
    }
    const field={key:'c',code:'KeyC',windowsVirtualKeyCode:67,nativeVirtualKeyCode:67,modifiers:2}
    const ctrl={key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,nativeVirtualKeyCode:17}
    let held=false
    const chordDown=async()=>{
        assert.ok((await state()).focused,'Actual xterm lost focus before Ctrl+C')
        await cdp.call('Input.dispatchKeyEvent',{...ctrl,type:'rawKeyDown',modifiers:2})
        held=true
        await cdp.call('Input.dispatchKeyEvent',{...field,type:'rawKeyDown',autoRepeat:false})
        await delay(150)
    }
    const repeat=async()=>{
        assert.ok((await state()).focused,'Actual xterm lost focus before held repeat')
        await cdp.call('Input.dispatchKeyEvent',{...field,type:'rawKeyDown',autoRepeat:true})
        await delay(150)
    }
    const release=async()=>{
        await cdp.call('Input.dispatchKeyEvent',{...field,type:'keyUp'})
        await cdp.call('Input.dispatchKeyEvent',{...ctrl,type:'keyUp',modifiers:0})
        held=false
        await delay(200)
    }
    const witness=()=>cdp.eval('window.__wdCtrlCNativeWitness?.rows??[]')
    const stopWitness=()=>cdp.eval(`(()=>{const w=window.__wdCtrlCNativeWitness;if(w){for(const t of w.types)document.removeEventListener(t,w.observe,true);delete window.__wdCtrlCNativeWitness}return true})()`)
    try{
        assert.equal((await state()).panels,0,'Close all payload controls first')
        // Unique known synthetic RX, with the full marker on an ordinary row.
        const bytes=Buffer.from('\r\n'+marker+'\r\n')
        assert.ok(await fixture(cdp,'(f.active.inject('+JSON.stringify([...bytes])+'),true)'))
        const locate=()=>cdp.eval(`(()=>{const screen=document.querySelector('serial-tab .xterm-screen');const rows=[...screen?.querySelectorAll('.xterm-rows>div')??[]].filter(e=>e.textContent.trim()===${JSON.stringify(marker)});if(!screen||rows.length!==1)return false;const row=rows[0];const text=row.textContent,index=text.indexOf(${JSON.stringify(marker)});const walker=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);let offset=0,start,end;for(let n=walker.nextNode();n;n=walker.nextNode()){const length=n.length;if(!start&&index>=offset&&index<offset+length)start=[n,index-offset];if(!end&&index+${marker.length}>offset&&index+${marker.length}<=offset+length)end=[n,index+${marker.length}-offset];offset+=length}if(!start||!end)return false;const range=document.createRange();range.setStart(...start);range.setEnd(...end);const r=range.getBoundingClientRect(),cell=r.width/${marker.length};if(cell<3||r.height<5)return false;const y=r.top+r.height/2,a={x:r.left+cell*.15,y},b={x:r.right-cell*.15,y};const hit=p=>{const e=document.elementFromPoint(p.x,p.y);return e&&screen.contains(e)};return hit(a)&&hit(b)?{a,b,w:r.width,h:r.height}:false})()`)
        const equal=(a,b)=>a&&b&&['a','b'].every(k=>Math.abs(a[k].x-b[k].x)<.5&&Math.abs(a[k].y-b[k].y)<.5)
        const pos=await wait('exact visible serial selection row stable',async()=>{const a=await locate();if(!a)return false;await delay(120);const b=await locate();return equal(a,b)?b:false},20000)
        await stopWitness()
        await cdp.eval(`(()=>{const w={rows:[],types:['mousedown','mouseup','keydown','keyup']};w.observe=e=>{if(w.rows.length>=64)return;w.rows.push({type:e.type,trusted:e.isTrusted,key:e.key??null,repeat:e.repeat??false,ctrl:e.ctrlKey??false,inside:!!e.target.closest?.('serial-tab .xterm'),helper:e.target.matches?.('.xterm-helper-textarea')??false})};window.__wdCtrlCNativeWitness=w;for(const t of w.types)document.addEventListener(t,w.observe,true);return true})()`)
        await cdp.call('Input.dispatchMouseEvent',{...pos.a,type:'mouseMoved',button:'none',buttons:0})
        await delay(100);assert.ok(equal(pos,await locate()),'Selection row moved before trusted drag')
        await cdp.call('Input.dispatchMouseEvent',{...pos.a,type:'mousePressed',button:'left',buttons:1,clickCount:1})
        try{
            for(let i=1;i<=8;i++)await cdp.call('Input.dispatchMouseEvent',{x:pos.a.x+(pos.b.x-pos.a.x)*i/8,y:pos.a.y,type:'mouseMoved',button:'left',buttons:1})
        }finally{await cdp.call('Input.dispatchMouseEvent',{...pos.b,type:'mouseReleased',button:'left',buttons:0,clickCount:1})}
        await wait('actual serial selection overlay and focus',async()=>{const s=await state();return s.focused&&s.selection})
        const pointer=(await witness()).filter(x=>x.type==='mousedown'||x.type==='mouseup')
        assert.deepEqual(pointer.map(x=>[x.type,x.trusted,x.inside]),[['mousedown',true,true],['mouseup',true,true]])
        evidence.trustedMouse=true;evidence.selectionGeometry=pos
        await clipboard('set','WD_CTRL_C_CLIPBOARD_SENTINEL')
        await chordDown()
        await wait('actual Windows Ctrl+C clipboard exact',async()=>await clipboard('get')===marker)
        await repeat();await repeat();await release()
        assert.equal(await clipboard('get'),marker)
        const afterCopy=await noUnexpected('selected held copy')
        assert.deepEqual(afterCopy.manualPhases,prior.manualPhases);assert.equal(afterCopy.manualActive,false)
        evidence.selectedHeldZeroTX=true
        // After explicit user-like pointer clear, one held abort produces
        // exactly one byte. A separate fresh command after release yields the
        // second byte; synthetic boundary rejects any extra/repeated frames.
        await click(cdp,'serial-tab .xterm-screen')
        await wait('actual terminal no selection',async()=>{const s=await state();return s.focused&&!s.selection})
        await fixture(cdp,"(f.beginManual('intelligent-ctrlc',[[3],[3]]),true)")
        const frames=async()=> (await noUnexpected('ordinary ctrl+c')).manualPhases.at(-1).actual
        await chordDown();await wait('one ordinary interrupt',async()=>JSON.stringify(await frames())==='[[3]]')
        await repeat();await repeat();await release();assert.deepEqual(await frames(),[[3]])
        evidence.noSelectionHeldExactlyOnce=true
        await chordDown();await wait('one fresh interrupt after release',async()=>JSON.stringify(await frames())==='[[3],[3]]');await release()
        assert.deepEqual(await frames(),[[3],[3]])
        await fixture(cdp,'(f.endManual(),true)')
        evidence.freshAfterReleaseExactlyOnce=true;evidence.manualPhase=(await stats(cdp)).manualPhases.at(-1)
        const rows=await witness(),keys=rows.filter(x=>x.type==='keydown'&&x.key==='c')
        assert.deepEqual(keys.map(x=>x.repeat),[false,true,true,false,true,true,false])
        assert.ok(keys.every(x=>x.trusted&&x.ctrl&&x.helper&&x.inside),'Native key target or trust mismatch')
        assert.equal(rows.filter(x=>x.type==='keyup'&&x.key==='c'&&x.trusted&&x.helper).length,3)
        evidence.witness=rows;evidence.pass=true
        return evidence
    }catch(error){evidence.failure=String(error?.message??error).slice(0,500);try{evidence.state=await state();evidence.peer=await stats(cdp);evidence.witness=await witness()}catch{};throw error}
    finally{
        if(held)await release().catch(()=>undefined)
        await stopWitness().catch(()=>undefined)
        await clipboard('clear').catch(()=>undefined)
        if(evidenceDir)await writeFile(join(evidenceDir,'rc24-intelligent-ctrlc-native-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)
    }
}
