// CI-only positive synthetic native port. It never delegates list/open to the
// physical serial module and permits one explicitly armed bounded exact write.
export function installBootstrapSerialPeer(key,path,expected,ready,echo){
 const req=window.nodeRequire||(typeof require==='function'?require:window.require)
 const module=req('@serialport/bindings-cpp'),binding=module.autoDetect()
 const check=(ok,msg)=>{if(!ok)throw Error(msg)}
 const finite=a=>Array.isArray(a)&&a.length>0&&a.length<=128&&a.every(b=>Number.isInteger(b)&&b>=0&&b<=255)
 check(path==='COM293'&&!window[key]&&binding===module.autoDetect()&&typeof binding.list==='function'&&typeof binding.open==='function','Unsafe bootstrap native boundary')
 check(finite(expected)&&finite(ready)&&finite(echo),'Invalid bounded bootstrap vectors')
 const descriptors=Object.fromEntries(['list','open'].map(k=>[k,Object.getOwnPropertyDescriptor(binding,k)]))
 const restore=()=>{for(const k of ['list','open']){if(descriptors[k])Object.defineProperty(binding,k,descriptors[k]);else delete binding[k]}}
 const equal=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i])
 const state={active:null,opens:[],listCalls:0,closes:0,armed:false,readySent:false,echoSent:false,tx:[],writes:[],rxDelivered:[],faults:[],
  snapshot(){return {active:!!this.active,opens:this.opens,listCalls:this.listCalls,closes:this.closes,armed:this.armed,readySent:this.readySent,echoSent:this.echoSent,tx:this.tx,writes:this.writes,rxDelivered:this.rxDelivered,faults:this.faults}},
  startReady(){check(this.active&&!this.readySent&&!this.armed&&!this.tx.length,'Unexpected ready boundary');this.readySent=true;this.active.inject(ready)},
  arm(){check(this.active&&this.readySent&&!this.armed&&!this.tx.length&&equal(this.rxDelivered,ready),'Bootstrap not ready');this.armed=true},
  dispose(){check(!this.active&&this.closes===1&&this.echoSent&&equal(this.tx,expected)&&equal(this.rxDelivered,[...ready,...echo])&&!this.faults.length,'Cannot restore live/incomplete synthetic port');restore();delete window[key]}
 }
 const list=async()=>{state.listCalls++;return [{path,manufacturer:'WD ordinary bootstrap synthetic peer',serialNumber:''}]}
 const open=async options=>{
  try{check(options.path===path&&!state.active&&state.opens.length===0,'Refusing non-owned physical or repeated serial open');check(options.baudRate===115200&&options.dataBits===8&&options.stopBits===1&&options.parity==='none'&&!options.xon&&!options.xoff&&!options.xany&&!options.rtscts,'Unexpected line configuration')}
  catch(e){state.faults.push(String(e.message).slice(0,120));throw e}
  state.opens.push({path:options.path,baudRate:options.baudRate,dataBits:options.dataBits,stopBits:options.stopBits,parity:options.parity})
  let pending=null,queue=[];const disconnected=()=>Object.assign(Error('Synthetic serial port closed'),{canceled:true})
  const pump=()=>{if(!pending||!queue.length)return;const {buffer,offset,length,resolve}=pending;pending=null;const chunk=queue.splice(0,length);buffer.set(chunk,offset);state.rxDelivered.push(...chunk);resolve({buffer,bytesRead:chunk.length})}
  const p={isOpen:true,
   inject(bytes){check(this.isOpen&&queue.length+bytes.length<=256,'Synthetic bootstrap RX queue overflow');queue.push(...bytes);pump()},
   read(buffer,offset,length){if(!this.isOpen)return Promise.reject(disconnected());check(!pending,'Overlapping bootstrap read');return new Promise((resolve,reject)=>{pending={buffer,offset,length,resolve,reject};pump()})},
   async write(buffer){
    if(!buffer.length)return
    try{check(this.isOpen&&state.armed&&!state.echoSent,'Unexpected TX before approval, after echo or close');const bytes=Array.from(buffer);const combined=[...state.tx,...bytes];check(combined.length<=expected.length&&combined.every((b,i)=>b===expected[i]),'Wrong/duplicate bootstrap TX bytes');state.tx=combined;state.writes.push(bytes.length);if(equal(state.tx,expected)){state.echoSent=true;this.inject(echo)}}catch(e){state.faults.push(String(e.message).slice(0,120));throw e}
   },
   async drain(){},async flush(){queue=[]},async update(){throw Error('Unexpected bootstrap baud mutation')},
   async close(){check(this.isOpen&&state.active===this,'Unexpected bootstrap close');this.isOpen=false;state.closes++;if(pending){pending.reject(disconnected());pending=null}queue=[];state.active=null}
  }
  state.active=p;return p
 }
 try{for(const [k,v] of Object.entries({list,open}))Object.defineProperty(binding,k,{configurable:true,writable:true,enumerable:true,value:v});check(module.autoDetect().open===open&&module.autoDetect().list===list,'Cannot verify synthetic native interception');Object.defineProperty(window,key,{configurable:true,value:state})}catch(e){restore();throw e}
 return true
}
