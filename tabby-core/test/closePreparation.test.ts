import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ClosePreparationOwnership,runPreparedClose,type ClosePreparationOwner,type ClosePreparationTab} from '../src/closePreparation'
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {resolve,promise}}
class Leaf implements ClosePreparationTab {
    parent?:unknown
    owner=new ClosePreparationOwnership()
    frozen=false
    checked=0
    prepareGate?:Promise<void>
    veto=false
    getClosePreparationChildren():ReadonlyArray<ClosePreparationTab>|null{return null}
    async canClose(){this.checked++;return !this.veto}
    async prepareForClose(owner:ClosePreparationOwner){
        if(!this.owner.claim(owner))return false
        this.frozen=true;await this.prepareGate;return true
    }
    cancelPreparedClose(owner:ClosePreparationOwner){
        if(this.owner.release(owner))this.frozen=false
    }
}
class Split extends Leaf {
    constructor(public children:Leaf[]){super();for(const child of children)child.parent=this}
    getClosePreparationChildren(){return this.children}
}
test('concurrent close B cannot borrow or cancel A frozen recording',async()=>{
    const first=new Leaf(),slow=new Leaf(),gate=deferred()
    slow.prepareGate=gate.promise
    const split=new Split([first,slow])
    let committed=false
    const a=runPreparedClose(()=>[split],owner=>{assert.equal(first.owner.owns(owner),true);assert.equal(first.frozen,true);committed=true})
    while(!slow.frozen)await Promise.resolve()
    const b=await runPreparedClose(()=>[first],()=>assert.fail('B must not commit'))
    assert.equal(b,false);assert.equal(first.frozen,true)
    gate.resolve();assert.equal(await a,true);assert.equal(committed,true)
})
test('owner rollback cannot release a different owner',()=>{
    const ownership=new ClosePreparationOwnership(),a={},b={}
    assert.equal(ownership.claim(a),true);assert.equal(ownership.claim(b),false)
    assert.equal(ownership.release(b),false);assert.equal(ownership.owns(a),true)
    assert.equal(ownership.release(a),true);assert.equal(ownership.claim(b),true)
})
test('adding leaf after earlier split prepared vetoes and unfreezes original',async()=>{
    const early=new Leaf(),late=new Leaf(),gate=deferred(),split=new Split([early])
    late.prepareGate=gate.promise
    const operation=runPreparedClose(()=>[split,late],()=>assert.fail('structure changed'))
    while(!late.frozen)await Promise.resolve()
    const added=new Leaf();added.parent=split;split.children.push(added)
    gate.resolve();assert.equal(await operation,false);assert.equal(early.frozen,false);assert.equal(late.frozen,false)
    assert.equal(added.checked,0)
})
test('canClose checks all leaves before any prepare',async()=>{
    const a=new Leaf(),b=new Leaf();b.veto=true
    assert.equal(await runPreparedClose(()=>[new Split([a,b])],()=>assert.fail()),false)
    assert.equal(a.frozen,false)
})
