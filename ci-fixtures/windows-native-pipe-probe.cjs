// Driver-free CI probe. No enumerated COM port is ever opened.
// Own a short random named pipe so the pinned binding's native path prefix
// creates the exact benign IPC endpoint. Win32 must reject it as a serial DCB.
const assert = require('node:assert/strict')
const net = require('node:net')
const { randomBytes, createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const ts = require('typescript')
const { SerialPortStream } = require('@serialport/stream')
const { autoDetect } = require('@serialport/bindings-cpp')
assert.equal(process.platform, 'win32')
const file = resolve(process.argv[2], 'tabby-serial/src/services/windowsBinding.ts')
const code = ts.transpileModule(readFileSync(file,'utf8'), {compilerOptions:{
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
}}).outputText
const m = {exports:{}}
new Function('module','exports',code)(m,m.exports)
const binding = m.exports.guardWindowsBinding(autoDetect())
const name = 'w'+randomBytes(2).toString('hex').slice(0,3)
const ordinary = '\\\\.\\pipe\\'+name
const nativePath = 'pipe\\'+name
assert.equal(nativePath.length,9)
let nativeReceived = 0
const sockets = new Set()
const server = net.createServer(socket=>{
    sockets.add(socket)
    socket.on('error',()=>{})
    socket.on('data',data=>{nativeReceived+=data.length;socket.write(data)})
    socket.once('close',()=>sockets.delete(socket))
})
const wait = ms=>new Promise(r=>setTimeout(r,ms))
const hash=b=>createHash('sha256').update(b).digest('hex')
async function attemptNativeOpen(){
    const serial=new SerialPortStream({binding,path:nativePath,autoOpen:false,baudRate:115200,
        dataBits:8,stopBits:1,parity:'none',rtscts:false,xon:false,xoff:false,xany:false})
    const result=await new Promise(resolve=>serial.open(resolve))
    if(!result){
        await new Promise((resolve,reject)=>serial.close(error=>error?reject(error):resolve()))
        assert.fail('named pipe unexpectedly accepted DCB')
    }
    assert.match(result.message,/GetCommState/i)
    assert.equal(serial.isOpen,false)
    return result.message
}
async function main(){
    const listed=await binding.list()
    // Report only enumeration on the CI VM, not access to any enumerated COM.
    console.log('NATIVE_ENUM',JSON.stringify({portCount:listed.length,paths:listed.map(x=>x.path)}))
    await new Promise((r,j)=>server.once('error',j).listen(ordinary,r))
    const first=await attemptNativeOpen(), second=await attemptNativeOpen()
    assert.equal(nativeReceived,0,'native serial must not send anything to nonserial pipe')
    const expected=Buffer.from(Array.from({length:512},(_,i)=>(i*31+7)&255))
    const chunks=[]
    const ordinaryHash=await new Promise((res,rej)=>{
        const client=net.createConnection(ordinary)
        client.on('error',rej)
        client.on('connect',()=>client.write(expected))
        client.on('data',b=>{
            chunks.push(b)
            const actual=Buffer.concat(chunks)
            if(actual.length>=expected.length){
                try{assert.deepEqual(actual,expected);client.end();res(hash(actual))}catch(e){client.destroy();rej(e)}
            }
        })
    })
    assert.equal(nativeReceived,512)
    assert.equal(ordinaryHash,hash(expected))
    console.log('WINDOWS_NATIVE_PIPE_NEGATIVE_PROOF',JSON.stringify({
        first,second,normalPipeEchoBytes:512,sha256:ordinaryHash,
        nativeSerialOpen:false,enumeratedCOMOpened:false,driverInstalled:false,
        failedOpenLeaseReleased:true
    }))
}
const timer=setTimeout(()=>{console.error('probe timeout');process.exit(1)},15000)
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
    clearTimeout(timer)
    for(const socket of sockets)socket.destroy()
    server.close()
})
