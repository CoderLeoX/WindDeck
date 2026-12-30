import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'

test('real serial XMODEM template exposes explicit 128/1K selection and disables changes while busy',()=>{
    const source=readFileSync(new URL('../src/components/serialTab.component.pug',import.meta.url),'utf8')
    const html=pug.render(source,{pretty:true})
    const parsed=parseTemplate(html,'serialTab.component.html')
    assert.deepEqual(parsed.errors??[],[],parsed.errors?.map(e=>e.msg).join('\n'))
    const nodes=[]
    const visit=items=>{for(const n of items){nodes.push(n);if(n.children)visit(n.children)}}
    visit(parsed.nodes)
    const select=nodes.find(n=>n.name==='select'&&n.inputs?.some(i=>i.name==='ngModel'&&i.value.source==='xmodemBlockSize'))
    assert.ok(select)
    assert.ok(select.inputs.some(i=>i.name==='disabled'&&i.value.source==='xmodemBusy'))
    assert.ok(select.outputs.some(o=>o.name==='ngModelChange'))
    const options=select.children.filter(n=>n.name==='option')
    assert.deepEqual(options.map(o=>o.inputs.find(i=>i.name==='ngValue').value.source),['128','1024'])
    assert.match(html,/128 bytes \(compatible default\)/)
    assert.match(html,/1K \(CRC receiver only\)/)
    assert.match(html,/no automatic fallback after frame errors/)
})


test('real serial template renders line state and counters and has explicit non-TX reset/clear actions',()=>{
    const source=readFileSync(new URL('../src/components/serialTab.component.pug',import.meta.url),'utf8')
    const html=pug.render(source,{pretty:true})
    const parsed=parseTemplate(html,'serialTab.component.html')
    assert.deepEqual(parsed.errors??[],[],parsed.errors?.map(e=>e.msg).join('\n'))
    assert.match(html,/serialLineSettings/)
    assert.match(html,/RX {{session\?\.rxBytes \|\| 0}} B · TX queued {{session\?\.txQueuedBytes \|\| 0}} B/)
    assert.match(html,/TX does not prove remote delivery/)
    assert.match(html,/\(click\)="resetTrafficCounters\(\)"/)
    assert.match(html,/\(click\)="clearRxHex\(\)"/)
})


test('real serial template exposes explicit paced checkbox, interval, one-time Send and cancel',()=>{
 const source=readFileSync(new URL('../src/components/serialTab.component.pug',import.meta.url),'utf8')
 const html=pug.render(source,{pretty:true})
 const parsed=parseTemplate(html,'serialTab.component.html')
 assert.deepEqual(parsed.errors??[],[],parsed.errors?.map(e=>e.msg).join('\n'))
 assert.match(html,/aria-label="Send text line by line"/)
 assert.match(html,/min="100" max="10000"/)
 assert.match(html,/aria-label="Cancel paced serial send"/)
 assert.match(html,/Explicit one-time send, max 128 lines \/ 4096 bytes/)
 assert.match(html,/{{payloadMode === 'text' && pacedSendEnabled \? 'Send lines' : 'Send'}}/)
})
