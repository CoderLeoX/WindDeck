/** Presentation bridge; the terminal plugin owns command validation and sending. */
export interface WorkspaceQuickBarItem {
    readonly group: string
    readonly title: string
    readonly text: string
    readonly appendCR: boolean
    readonly escaped?: true
}

export interface WorkspaceQuickBarGroup {
    readonly title: string
    readonly commands: readonly WorkspaceQuickBarItem[]
}

export abstract class WorkspaceQuickBarProvider {
    abstract get groups (): readonly WorkspaceQuickBarGroup[]
    abstract get visibleGroups (): readonly WorkspaceQuickBarGroup[]
    abstract get selectedGroup (): string|null
    abstract selectGroup (title: string): void
    abstract get target (): string|null
    abstract get available (): boolean
    abstract activate (item: WorkspaceQuickBarItem): Promise<void>
    modify? (item: WorkspaceQuickBarItem, heldOpeningKey?: string): Promise<void>
    trackModifyKeyDown? (event: KeyboardEvent): void
}
