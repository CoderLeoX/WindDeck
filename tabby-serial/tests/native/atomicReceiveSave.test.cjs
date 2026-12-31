const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),fsp=require('node:fs/promises'),ts=require('typescript')
const {join}=require('node:path'),{tmpdir}=require('node:os')
const filename=join(__dirname,'../../../tabby-electron/src/services/localFileBrowser.ts')
const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
const mod={exports:{}};new Function('require','module','exports',code)(require,mod,mod.exports)
const {prepareLocalAtomicDestination,saveLocalAtomicFile}=mod.exports
const withDir=async action=>{const dir=await fsp.mkdtemp(join(tmpdir(),'winddeck-atomic-'));try{await action(dir)}finally{await fsp.rm(dir,{recursive:true,force:true})}}
test('atomic receive creates only complete new file and removes staging',()=>withDir(async dir=>{
    const to=join(dir,'receive.bin'),destination=await prepareLocalAtomicDestination(to),bytes=Uint8Array.from({length:32768},(_,i)=>i&255)
    await saveLocalAtomicFile(destination,bytes,()=>true)
    assert.deepEqual(await fsp.readFile(to),Buffer.from(bytes));assert.deepEqual(await fsp.readdir(dir),['receive.bin'])
    await assert.rejects(prepareLocalAtomicDestination(to),/already exists/)
}))
test('atomic receive does not clobber file created in finalization race',()=>withDir(async dir=>{
    const to=join(dir,'receive.bin'),destination=await prepareLocalAtomicDestination(to),bytes=Uint8Array.of(9)
    const guard=()=>{
        if(fs.readdirSync(dir).some(name=>name.startsWith('.winddeck-receive-'))&&!fs.existsSync(to))fs.writeFileSync(to,'preserve')
        return true
    }
    await assert.rejects(saveLocalAtomicFile(destination,bytes,guard))
    assert.equal(await fsp.readFile(to,'utf8'),'preserve');assert.deepEqual(await fsp.readdir(dir),['receive.bin'])
}))
test('cancellation while staging leaves no partial final or temporary file',()=>withDir(async dir=>{
    const to=join(dir,'receive.bin'),destination=await prepareLocalAtomicDestination(to)
    await assert.rejects(saveLocalAtomicFile(destination,Uint8Array.of(1),()=>!fs.readdirSync(dir).some(name=>name.startsWith('.winddeck-receive-'))),/cancelled/)
    assert.deepEqual(await fsp.readdir(dir),[])
}))
test('invalid or altered path and Windows reserved device names rejected',()=>withDir(async dir=>{
    await assert.rejects(prepareLocalAtomicDestination(join(dir,'CON.bin')), /valid local filename/)
    await assert.rejects(prepareLocalAtomicDestination('relative.bin'), /absolute/)
    const destination=await prepareLocalAtomicDestination(join(dir,'new.bin'))
    await assert.rejects(saveLocalAtomicFile({...destination,path:join(dir,'other.bin')},Uint8Array.of(1),()=>true),/changed/)
    assert.deepEqual(await fsp.readdir(dir),[])
}))
