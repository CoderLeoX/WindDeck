// Offline integration test for explicitly enabled actual RC7 log writer sidecar.
import assert from 'node:assert/strict'
import { fork, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripTypeScriptTypes } from 'node:module'

const root=new URL('../tabby-terminal/src/recording/',import.meta.url)
const uri=s=>'data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(s,{mode:'transform'})).toString('base64')
const writerURI=uri(await readFile(new URL('dailySessionLog.ts',root),'utf8'))
const { DailySessionLog }=await import(writerURI)
const { SerialRecordingController, normalizeSerialRecordingSettings }=await import(uri((await readFile(new URL('serialRecording.ts',root),'utf8')).replace("'./dailySessionLog'",JSON.stringify(writerURI))))
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const status=async(file)=>(await readFile(file,'utf8')).trim().split('\n').filter(Boolean).map(x=>JSON.parse(x))
const until=async(fn)=>{
    for(let tries=0;tries<200;tries++){
        try{const v=await fn();if(v)return v}catch{}
        await sleep(20)
    }
    throw Error('condition timed out')
}
const dirArg=process.argv[3], enabled=process.argv[4]==='on'
const payload=Buffer.from('historical RX is never modified\x00\xff\n','latin1')
if(process.argv[2]==='collector'){
    const recorder=new SerialRecordingController(undefined,(options,notify)=>new DailySessionLog(options,notify,{healthIntervalMs:70}))
    assert(recorder.start({directory:dirArg,filenamePattern:'test-{date}-{session}',...(enabled?{captureHealth:true}:{})},'offline','synthetic-only'))
    process.on('message',async m=>{
        if(m==='write'){
            assert(recorder.append(payload));const s=await recorder.flush();assert.equal(s.writtenRawBytes,payload.length);process.send('written')
        }
        if(m==='close'){
            const s=await recorder.stop();assert.equal(s.state,'closed');process.send('close-resolved')
        }
    })
    process.send('started')
}else{
    assert.equal(normalizeSerialRecordingSettings().captureHealth,undefined)
    assert.equal(normalizeSerialRecordingSettings({captureHealth:'true'}).captureHealth,undefined)
    assert.equal(normalizeSerialRecordingSettings({captureHealth:true}).captureHealth,true)
    const children=[],base=await mkdtemp(join(tmpdir(),'winddeck-health-lifecycle-'))
    const script=fileURLToPath(import.meta.url), watch=fileURLToPath(new URL('watch-capture-health.mjs',import.meta.url))
    async function create(label,on){
        const dir=join(base,label)
        const child=fork(script,['collector',dir,on?'on':'off'],{stdio:['ignore','inherit','inherit','ipc']})
        children.push(child)
        await once(child,'message')
        return {dir,child}
    }
    async function request(child,message,expected){
        const response=once(child,'message')
        child.send(message)
        assert.equal((await response)[0],expected)
    }
    async function observer(dir){
        const name=await until(async()=>(await readdir(dir)).find(x=>x.startsWith('capture-health-')))
        const heartbeat=join(dir,name)
        await until(async()=>(await status(heartbeat)).length>=2)
        const ledger=join(dir,'observer-ledger.jsonl')
        const monitor=spawn(process.execPath,[watch,heartbeat,ledger,'320','20'],{stdio:['ignore','ignore','inherit']})
        children.push(monitor)
        const exited=once(monitor,'exit')
        await until(async()=>(await status(ledger)).some(x=>x.event==='checkpoint'))
        return {heartbeat,ledger,monitor,exited}
    }
    try{
        const off=await create('off',false)
        await request(off.child,'write','written')
        await request(off.child,'close','close-resolved')
        assert.equal((await readdir(off.dir)).filter(x=>x.startsWith('capture-health-')).length,0)

        const closed=await create('healthy',true)
        const m1=await observer(closed.dir)
        await until(async()=>(await status(m1.ledger)).filter(x=>x.event==='checkpoint'&&x.checkpoint.rawOffset===0).length>=3)
        const idleRaw=(await readdir(closed.dir)).filter(x=>x.endsWith('.raw'))
        assert.equal(idleRaw.length,1)
        assert.equal((await readFile(join(closed.dir,idleRaw[0]))).length,0)
        await request(closed.child,'write','written')
        await until(async()=>(await status(m1.ledger)).some(x=>x.event==='checkpoint'&&x.checkpoint.rawOffset===payload.length))
        await request(closed.child,'close','close-resolved')
        assert.equal((await m1.exited)[0],0)
        const l1=await status(m1.ledger)
        assert.equal(l1.at(-1).event,'closed')
        assert.equal(l1.at(-1).lastConfirmed.rawOffset,payload.length)
        assert(l1.at(-1).confirmedExposureMs>0)
        assert.equal(l1.filter(x=>x.event==='gap').length,0)
        const files1=await readdir(closed.dir)
        assert.deepEqual(await readFile(join(closed.dir,files1.find(x=>x.endsWith('.raw')))),payload)

        const crashed=await create('killed',true)
        const m2=await observer(crashed.dir)
        await request(crashed.child,'write','written')
        await until(async()=>(await status(m2.ledger)).some(x=>x.event==='checkpoint'&&x.checkpoint.rawOffset===payload.length))
        const rawFile=(await readdir(crashed.dir)).find(x=>x.endsWith('.raw'))
        const before=await readFile(join(crashed.dir,rawFile))
        crashed.child.kill('SIGKILL')
        assert.equal((await m2.exited)[0],3)
        const l2=await status(m2.ledger)
        assert.equal(l2.at(-1).event,'gap')
        assert.equal(l2.at(-1).reason,'heartbeat-timeout')
        assert.equal(l2.at(-1).lastConfirmed.rawOffset,payload.length)
        assert(l2.at(-1).atMs-l2.at(-1).lastConfirmed.atMs>=320)
        assert.deepEqual(await readFile(join(crashed.dir,rawFile)),before)
        assert(!JSON.stringify(l2).includes('historical RX'))
        assert(!JSON.stringify(await status(m2.heartbeat)).includes('historical RX'))
        console.log(JSON.stringify({passed:true,defaultSidecar:false,idleCheckpoints:l1.filter(x=>x.event==='checkpoint'&&x.checkpoint.rawOffset===0).length,
            normalCloseOffset:l1.at(-1).lastConfirmed.rawOffset,confirmedExposureMs:l2.at(-1).confirmedExposureMs,
            excludedTailMs:l2.at(-1).atMs-l2.at(-1).lastConfirmed.atMs,rawUnchanged:true,monitorExitCode:3,syntheticOnly:true},null,2))
    }finally{
        for(const c of children)if(c.exitCode===null&&c.signalCode===null)c.kill('SIGKILL')
        await Promise.all(children.map(c=>c.exitCode===null&&c.signalCode===null?once(c,'exit'):Promise.resolve()))
        await rm(base,{recursive:true,force:true})
    }
}
