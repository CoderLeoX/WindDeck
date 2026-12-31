// Opt-in actual Linux PTY/native serial port; independent Python XMODEM sender.
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {createInterface}=require('node:readline')
const {mkdtemp,writeFile,rm}=require('node:fs/promises')
const {readFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {createHash}=require('node:crypto')
const ts=require('typescript')
const {autoDetect}=require('@serialport/bindings-cpp')
const {SerialPortStream}=require('@serialport/stream')
const load=(name,deps={})=>{
    const code=ts.transpileModule(readFileSync(join(__dirname,'../../src',name+'.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
    const module={exports:{}}
    new Function('require','module','exports',code)(n=>deps[n]??require(n),module,module.exports)
    return module.exports
}
const {XModemReceiver}=load('xmodemReceiver',{'./xmodemSender':load('xmodemSender')})
;(async()=>{
    for(const [mode,size,oneK] of [['crc',32905,false],['crc',263111,true],['checksum',513,false]]){
        const dir=await mkdtemp(join(tmpdir(),'winddeck-native-receive-')),file=join(dir,'source.bin')
        const source=Buffer.from(Array.from({length:size},(_,i)=>(i*31+7)%256))
        source[size-1]=0x1a;await writeFile(file,source)
        const child=spawn('python3',[join(__dirname,'xmodemPeer.py'),file,String(+oneK),'send'],{env:{...process.env,PYTHONPATH:process.env.XMODEM_PEER_PATH}})
        const done=once(child,'exit'),stream=createInterface({input:child.stdout})[Symbol.asyncIterator]()
        child.stderr.pipe(process.stderr)
        const path=(await stream.next()).value
        assert.match(path,/^\/dev\/pts\/\d+$/)
        const port=new SerialPortStream({binding:autoDetect(),path,baudRate:115200,autoOpen:false})
        const close=()=>new Promise((r,j)=>port.close(e=>e?j(e):r()))
        try{
            await new Promise((r,j)=>port.open(e=>e?j(e):r()))
            let controls=0
            const rx=new XModemReceiver({mode,responseTimeoutMs:3000,write:packet=>new Promise((r,j)=>{controls+=packet.length;port.write(Buffer.from(packet),e=>e?j(e):port.drain(e=>e?j(e):r()))})})
            port.on('data',bytes=>rx.receive(bytes))
            port.on('error',err=>console.error('serial error:',err.message))
            child.stdin.write('GO\n')
            const result=await rx.download();assert.equal(result.status,'success',JSON.stringify(result))
            const peer=(await stream.next()).value;assert.match(peer,/^PEER /)
            assert.deepEqual(Buffer.from(result.bytes.subarray(0,size)),source)
            assert.ok(result.bytes.subarray(size).every(b=>b===0x1a))
            assert.equal(result.bytes.length, Math.ceil(size/(oneK?1024:128))*(oneK?1024:128))
            const digest=createHash('sha256').update(source).digest('hex');assert.equal(digest,peer.split(' ')[2])
            console.log(JSON.stringify({mode,size,oneK,controls,sourceSHA256:digest,paddedBytes:result.bytes.length,paddedSHA256:createHash('sha256').update(result.bytes).digest('hex')}))
            if(port.isOpen)await close()
            assert.equal((await done)[0],0)
        }finally{if(port.isOpen)await close();child.kill();await rm(dir,{recursive:true,force:true})}
    }
})().catch(e=>{console.error(e);process.exitCode=1})
