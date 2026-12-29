import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import ts from 'typescript'
import { CurrentLogOpener } from '../../tabby-terminal/src/recording/currentLogOpener.ts'
import { SerialRecordingController } from '../../tabby-terminal/src/recording/serialRecording.ts'
import { ManualRecordingStart, recordingStatusLabel } from '../../tabby-terminal/src/recording/manualRecordingStart.ts'
import { canSaveProfileRecordingSettings, saveProfileRecordingSettings } from '../../tabby-terminal/src/recording/profileRecordingSettings.ts'

test('real Pug and Angular parse the current-log button and the actual Angular adapter delegates it', async () => {
    const source=readFileSync(new URL('../src/components/serialRecordingPanel.component.pug',import.meta.url),'utf8')
    const html=pug.render(source,{pretty:true})
    const parsed=parseTemplate(html,'serialRecordingPanel.component.html')
    assert.deepEqual(parsed.errors??[],[],parsed.errors?.map(e=>e.msg).join('\n'))
    const elements=[]
    const visit=nodes=>{for(const node of nodes){if(node.name==='button')elements.push(node);if(node.children)visit(node.children)}}
    visit(parsed.nodes)
    const button=elements.find(el=>el.outputs.some(event=>event.name==='click'&&event.handler.source==='openCurrentLog()'))
    assert.ok(button,'Missing current-log click binding')
    assert.ok(button.inputs.some(input=>input.name==='disabled'&&input.value.source==='!recording.currentLogPath || openingCurrentLog'))
    assert.match(html,/currentLogLabel/)
    assert.match(html,/openLogError/)

    // Actual component source, with Angular decorators and OS service inert.
    // The opener/controller objects are the production implementations.
    const componentSource=readFileSync(new URL('../src/components/serialRecordingPanel.component.ts',import.meta.url),'utf8')
    const { outputText }=ts.transpileModule(componentSource,{
        compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,experimentalDecorators:true},
    })
    const modules={
        '@angular/core':{Component:()=>v=>v,Input:()=>()=>{},Output:()=>()=>{},EventEmitter:class{}},
        'tabby-core':{PlatformService:class{}},
        'tabby-terminal':{ManualRecordingStart,recordingStatusLabel,canSaveProfileRecordingSettings,saveProfileRecordingSettings},
        '../serialRecording':{SerialRecordingController},
        '../currentLogOpener':{CurrentLogOpener},
    }
    const module={exports:{}}
    new Function('require','module','exports',outputText)(name=>{
        assert.ok(modules[name],'Unexpected module '+name);return modules[name]
    },module,module.exports)
    const dir=await mkdtemp(join(tmpdir(),'current-log-template-'))
    const c=new SerialRecordingController(),opened=[]
    const panel=new module.exports.SerialRecordingPanelComponent({openPath:async path=>{opened.push(path);return ''},showItemInFolder:()=>assert.fail()})
    panel.recording=c
    try {
        await c.prepareConnection({directory:dir,autoStart:true,timestampText:true},'fixture','COM6')
        c.append(Buffer.from('hello\n'))
        await c.flush()
        assert.equal(panel.currentLogLabel,'Open current text log')
        await panel.openCurrentLog()
        assert.deepEqual(opened,[c.currentLogPath])
        assert.match(await readFile(opened[0],'utf8'),/hello\n$/)
        assert.equal(panel.openLogError,null)
        panel.ngOnDestroy()
        await panel.openCurrentLog()
        assert.equal(opened.length,1)
    } finally {
        await c.dispose()
        await rm(dir,{recursive:true,force:true})
    }
})
