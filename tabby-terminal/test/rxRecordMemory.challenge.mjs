// Explicit adversarial gate: node --expose-gc tabby-terminal/test/rxRecordMemory.challenge.mjs
import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync} from 'node:fs'
const source=readFileSync(new URL('../src/recording/rxRecordTimeline.ts',import.meta.url),'utf8')
const {RxRecordTimeline,RxRecordCapture}=await import('data:text/javascript;base64,'+Buffer.from(ts.transpile(source,{target:ts.ScriptTarget.ES2016,module:ts.ModuleKind.ESNext})).toString('base64'))
assert.equal(typeof global.gc,'function','run with --expose-gc')
const gc=async()=>{await new Promise(r=>setImmediate(r));global.gc();await new Promise(r=>setImmediate(r));global.gc();return process.memoryUsage()}
const MB=1024*1024,at=Date.now()
const t=new RxRecordTimeline(),before=await gc()
function hugeStrings(){for(let i=0;i<20;i++){const input=String(i).padStart(3,'0')+'x'.repeat(4*MB-3)+'\n';t.receive(input,at+i)}}
hugeStrings();const retained=await gc(),snapshot=t.snapshot();assert.equal(snapshot.records,20);assert.ok(snapshot.text.length<90000);assert.ok(retained.heapUsed-before.heapUsed<8*MB,`retained huge backing string: ${retained.heapUsed-before.heapUsed}`)
t.reset();const released=await gc()
const b=new RxRecordCapture(),base=await gc()
function hugeBuffers(){for(let i=0;i<20;i++){const input=Buffer.alloc(4*MB,0x41);input[input.length-2]=10;input[input.length-1]=0xe4;b.receive(input,at+i)}}
hugeBuffers();const retainedBytes=await gc(),result=b.snapshot();assert.equal(result.records,20);assert.equal(result.pendingUTF8Bytes,1);assert.ok(retainedBytes.arrayBuffers-base.arrayBuffers<8*MB,`retained huge backing Buffer: ${retainedBytes.arrayBuffers-base.arrayBuffers}`);assert.ok(retainedBytes.heapUsed-base.heapUsed<8*MB)
b.reset();const bytesReleased=await gc()
console.log(JSON.stringify({string:{records:snapshot.records,renderedUnits:snapshot.text.length,retainedHeapDelta:retained.heapUsed-before.heapUsed,afterResetHeapDelta:released.heapUsed-before.heapUsed},bytes:{records:result.records,pendingUTF8Bytes:result.pendingUTF8Bytes,omittedReceiveBytes:result.omittedReceiveBytes,retainedArrayBufferDelta:retainedBytes.arrayBuffers-base.arrayBuffers,retainedHeapDelta:retainedBytes.heapUsed-base.heapUsed,afterResetArrayBufferDelta:bytesReleased.arrayBuffers-base.arrayBuffers,afterResetHeapDelta:bytesReleased.heapUsed-base.heapUsed}}))
