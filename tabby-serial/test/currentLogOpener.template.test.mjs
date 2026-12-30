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
    const reveal=elements.find(el=>el.outputs.some(event=>event.name==='click'&&event.handler.source==='revealRawLog()'))
    assert.ok(reveal,'Missing distinct RAW locator button')
    assert.ok(reveal.inputs.some(input=>input.name==='disabled'&&input.value.source==='!recording.currentRawLogPath || openingCurrentLog'))
    assert.match(html,/rawLogLabel/)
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
    const c=new SerialRecordingController(),opened=[],revealed=[]
    const panel=new module.exports.SerialRecordingPanelComponent()
    const platform={openPath:async path=>{opened.push(path);return ''},showItemInFolder:path=>revealed.push(path)}
    panel.opener=new CurrentLogOpener(platform,()=>panel.recording)
    panel.starter=new ManualRecordingStart({pickDirectory:async()=>null},()=>null,()=>{})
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
        assert.equal(panel.rawLogLabel,'Reveal current RAW file')
        await panel.revealRawLog()
        assert.deepEqual(revealed,[c.currentRawLogPath])
        assert.deepEqual(await readFile(revealed[0]),Buffer.from('hello\n'))
        assert.deepEqual(opened,[c.currentLogPath])
        await c.stop()
        assert.equal(panel.rawLogLabel,'Reveal last available RAW file')
        panel.ngOnDestroy()
        await panel.openCurrentLog()
        await panel.revealRawLog()
        assert.equal(opened.length,1)
        assert.equal(revealed.length,1)
    } finally {
        await c.dispose()
        await rm(dir,{recursive:true,force:true})
    }
})
