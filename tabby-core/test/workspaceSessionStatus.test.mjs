import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { describeWorkspaceSession } from '../src/components/workspaceSessionStatus.ts'

const stream = (overrides={}) => ({isOpen:true,path:'COM12',baudRate:115200,settings:{dataBits:8,parity:'none',stopBits:1},...overrides})
const serial = (session={open:true,serial:stream()}) => ({displayTitle:'IPC',profile:{type:'serial',options:{port:'COM999',baudrate:9600}},session})
const ssh = open => ({displayTitle:'Build',profile:{type:'ssh',options:{host:'private-host',username:'private-user',password:'never-display',privateKeys:['never-display']}},session:{open}})
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')

test('no focused terminal or unsupported tab never claims a connection', () => {
    assert.equal(describeWorkspaceSession(null),null)
    assert.equal(describeWorkspaceSession({displayTitle:'Settings'}),null)
    assert.equal(describeWorkspaceSession({displayTitle:'Local',profile:{type:'local'},session:{open:true}}),null)
})

test('serial shows only actual live stream settings, not conflicting future profile', () => {
    const actual=describeWorkspaceSession(serial())
    assert.deepEqual(actual,{title:'IPC',protocol:'Serial',open:true,serialDetails:'COM12 · 115200 · 8N1'})
    assert.doesNotMatch(JSON.stringify(actual),/COM999|9600/)
})

test('serial closing/disconnected/no stream never exposes stale port or framing', () => {
    for(const session of [null,{open:false,serial:stream()},{open:true,serial:null},{open:true,serial:stream({isOpen:false})},{open:'false',serial:stream()}]){
        assert.deepEqual(describeWorkspaceSession(serial(session)),{title:'IPC',protocol:'Serial',open:false,serialDetails:''})
    }
})

test('live baud rate changes and odd parity are read from current stream', () => {
    const live=stream({baudRate:57600,settings:{dataBits:7,parity:'odd',stopBits:2}})
    const tab=serial({open:true,serial:live})
    assert.equal(describeWorkspaceSession(tab).serialDetails,'COM12 · 57600 · 7O2')
    live.baudRate=921600
    assert.equal(describeWorkspaceSession(tab).serialDetails,'COM12 · 921600 · 7O2')
})

test('invalid or unknown stream settings cannot produce fabricated framing', () => {
    const live=stream({path:'',baudRate:'115200',settings:{dataBits:9,parity:'unknown',stopBits:3}})
    assert.equal(describeWorkspaceSession(serial({open:true,serial:live})).serialDetails,'')
    live.path='COM5';live.baudRate=4800
    assert.equal(describeWorkspaceSession(serial({open:true,serial:live})).serialDetails,'COM5 · 4800')
})

test('SSH shell open flag only, never profile target, user, path or credentials', () => {
    const tab=ssh(true)
    Object.defineProperty(tab.profile,'options',{get(){assert.fail('SSH profile options must not be read')}})
    assert.deepEqual(describeWorkspaceSession(tab),{title:'Build',protocol:'SSH',open:true,serialDetails:''})
    for(const open of [false,undefined,null,0,'true']){
      assert.deepEqual(describeWorkspaceSession(ssh(open)),{title:'Build',protocol:'SSH',open:false,serialDetails:''})
    }
})

test('SSH preserves only an existing displayed title; never falls back to host/user', () => {
    const tab=ssh(true)
    tab.displayTitle=null
    assert.deepEqual(describeWorkspaceSession(tab),{title:'',protocol:'SSH',open:true,serialDetails:''})
})

test('actual root uses only current split focused pane, never first or stale leaf', () => {
    const controller=read('../src/components/appRoot.component.ts')
    assert.match(controller,/const root = this\.app\.activeTab/)
    assert.match(controller,/root instanceof SplitTabComponent \? root\.getFocusedTab\(\) : root/)
    assert.match(controller,/return describeWorkspaceSession\(focused\)/)
})

test('status strip is Windows-only enabled setting, not in fullscreen', () => {
    const controller=read('../src/components/appRoot.component.ts')
    const settings=read('../../tabby-settings/src/components/windowSettingsTab.component.pug')
    for(const [name,enabled] of [['',false],['.web',false],['.windows',true]]){
        const config=read('../src/configDefaults'+name+'.yaml')
        assert.match(config,new RegExp('^showSessionStatusBar: '+enabled+'$','m'))
    }
    assert.match(controller,/this\.ready && this\.hostApp\.platform === Platform\.Windows\s+&& this\.config\.store\.showSessionStatusBar === true && !this\.hostWindow\.isFullscreen/)
    assert.match(settings,/hostApp\.platform === Platform\.Windows/)
    assert.match(settings,/\[\(ngModel\)\]='config\.store\.showSessionStatusBar'/)
})

test('narrow window layout preserves status and clips long title/details without overlay', () => {
    const template=read('../src/components/appRoot.component.pug')
    const styles=read('../src/components/appRoot.component.scss')
    assert.match(template,/^footer\.workspace-session-status\(\*ngIf='showSessionStatusBar'/m)
    assert.match(styles,/\.workspace-session-status \{\s*flex: 0 0 auto;/)
    assert.match(styles,/\.workspace-session-title,\s*\.workspace-session-live \{\s*min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;/)
    assert.match(styles,/\.workspace-session-kind,\s*\.workspace-session-state \{\s*flex: 0 0 auto;/)
})
