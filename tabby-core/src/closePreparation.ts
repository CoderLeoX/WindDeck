/** Owner tokens prevent one asynchronous close transaction from rolling back another. */
export type ClosePreparationOwner=object
export class ClosePreparationOwnership {
    private owner?:ClosePreparationOwner
    claim(owner:ClosePreparationOwner):boolean {
        if(this.owner&&this.owner!==owner)return false
        this.owner=owner;return true
    }
    owns(owner:ClosePreparationOwner):boolean {return this.owner===owner}
    release(owner:ClosePreparationOwner):boolean {
        if(this.owner!==owner)return false
        this.owner=undefined;return true
    }
    get pending():boolean{return !!this.owner}
}
export interface ClosePreparationTab {
    parent?:unknown
    canClose():Promise<boolean>
    getClosePreparationChildren():ReadonlyArray<ClosePreparationTab>|null
    prepareForClose(owner:ClosePreparationOwner):Promise<boolean>
    cancelPreparedClose(owner:ClosePreparationOwner):void
}
interface NodeSnapshot { tab:ClosePreparationTab,parent:unknown,children:NodeSnapshot[]|null }
function snapshot(tabs:ReadonlyArray<ClosePreparationTab>):NodeSnapshot[] {
    return tabs.map(tab=>({tab,parent:tab.parent,children:tab.getClosePreparationChildren()?.map(child=>snapshot([child])[0])??null}))
}
function equal(a:NodeSnapshot[],b:NodeSnapshot[]):boolean {
    return a.length===b.length&&a.every((node,i)=>{
        const other=b[i]
        return node.tab===other.tab&&node.parent===other.parent&&
            (node.children===null?other.children===null:other.children!==null&&equal(node.children,other.children))
    })
}
function leaves(nodes:NodeSnapshot[]):ClosePreparationTab[] {
    return nodes.flatMap(node=>node.children===null?[node.tab]:leaves(node.children))
}
/** Checks every leaf before mutating any. Commit must begin synchronous destruction
 * before its first await; snapshots reject leaf additions/moves after asynchronous preflight.
 * A competing transaction may veto, but cannot cancel another owner. */
export async function runPreparedClose(
    currentRoots:()=>ReadonlyArray<ClosePreparationTab>,
    commit:(owner:ClosePreparationOwner)=>void,
    checkCanClose=true,
):Promise<boolean>{
    const owner:ClosePreparationOwner={}
    const original=snapshot(currentRoots())
    const tabs=leaves(original)
    const attempted:ClosePreparationTab[]=[]
    const intact=()=>equal(original,snapshot(currentRoots()))
    let committed=false
    try{
        if(checkCanClose)for(const tab of tabs){
            if(!intact()||!await tab.canClose()||!intact())return false
        }
        for(const tab of tabs){
            if(!intact())return false
            attempted.push(tab)
            if(!await tab.prepareForClose(owner)||!intact())return false
        }
        if(!intact())return false
        commit(owner)
        committed=true
        return true
    }finally{
        if(!committed)for(const tab of attempted)tab.cancelPreparedClose(owner)
    }
}
