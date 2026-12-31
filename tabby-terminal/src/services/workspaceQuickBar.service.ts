import { Injectable, Injector } from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap'
import { AppService, ConfigService, NotificationsService, SplitTabComponent, WorkspaceQuickBarGroup, WorkspaceQuickBarItem, WorkspaceQuickBarProvider } from 'tabby-core'
import { BaseTerminalTabComponent } from '../api/baseTerminalTab.component'
import { normalizeQuickCommands, parseEditableQuickCommandGroups, quickCommandTargetLabel } from '../quickCommands'
import { QuickBarCommandEditorModalComponent } from '../components/quickBarCommandEditorModal.component'

@Injectable({ providedIn: 'root' })
export class TerminalWorkspaceQuickBar extends WorkspaceQuickBarProvider {
    private groupSelection: string|null = null
    private cachedGroups: readonly WorkspaceQuickBarGroup[]|null = null
    private modifying = false
    private readonly heldPencilKeys = new Set<string>()

    private pencilKeyIdentity (event: KeyboardEvent): string {
        return event.code && event.code !== 'Unidentified' ? event.code : event.key
    }

    // Ownership starts on the local pencil, not only the opening Enter/Space.
    // Before the dialog opens, guard its physically held keys if focus moves
    // away. A fresh same-key stroke outside is deliberate new input.
    private readonly pencilKeyGuard = (event: KeyboardEvent): void => {
        const id = this.pencilKeyIdentity(event)
        if (!this.heldPencilKeys.has(id)) { return }
        const local = event.target instanceof Element && !!event.target.closest('.quickbar-modify')
        if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
            if (event.type === 'keydown' && local) { return }
            this.heldPencilKeys.delete(id)
            if (!this.heldPencilKeys.size) this.releasePencilKeys()
            if (event.type === 'keydown') { return }
        }
        if (!local) {
            event.preventDefault()
            event.stopImmediatePropagation()
        }
    }

    private releasePencilKeys (): void {
        document.removeEventListener('keydown', this.pencilKeyGuard, true)
        document.removeEventListener('keyup', this.pencilKeyGuard, true)
        this.heldPencilKeys.clear()
    }

    trackModifyKeyDown (event: KeyboardEvent): void {
        if (!event.isTrusted || !(event.target instanceof Element) || !event.target.matches('.quickbar-modify')) { return }
        const id = this.pencilKeyIdentity(event)
        if (!id) { return }
        if (!this.heldPencilKeys.size) {
            document.addEventListener('keydown', this.pencilKeyGuard, true)
            document.addEventListener('keyup', this.pencilKeyGuard, true)
        }
        this.heldPencilKeys.add(id)
    }

    constructor (private app: AppService, private config: ConfigService, private injector: Injector) {
        super()
        this.config.changed$.subscribe(() => {
            this.cachedGroups = null
            if (this.groupSelection !== null && !this.selectedGroup) { this.groupSelection = null }
        })
    }

    private get terminal (): BaseTerminalTabComponent<any>|null {
        const active = this.app.activeTab
        const focused = active instanceof SplitTabComponent ? active.getFocusedTab() : active
        return focused instanceof BaseTerminalTabComponent ? focused : null
    }

    get groups (): readonly WorkspaceQuickBarGroup[] {
        if (this.cachedGroups) { return this.cachedGroups }
        const groups = new Map<string, WorkspaceQuickBarItem[]>()
        for (const item of normalizeQuickCommands(this.config.store.terminal.quickCommands)) {
            const commands = groups.get(item.group) ?? []
            commands.push(item)
            groups.set(item.group, commands)
        }
        this.cachedGroups = Array.from(groups, ([title, commands]) => ({ title, commands }))
        return this.cachedGroups
    }

    get selectedGroup (): string|null {
        return this.groups.some(group => group.title === this.groupSelection) ? this.groupSelection : null
    }

    selectGroup (title: string): void {
        this.groupSelection = this.groups.some(group => group.title === title) ? title : null
    }

    get visibleGroups (): readonly WorkspaceQuickBarGroup[] {
        const selection = this.selectedGroup
        return selection === null ? this.groups : this.groups.filter(group => group.title === selection)
    }

    get available (): boolean {
        const tab = this.terminal
        return !!tab?.workspaceQuickBarCommand && tab.canSendQuickCommand
    }

    get target (): string|null {
        const tab = this.terminal
        if (!tab || !this.available) { return null }
        const root = tab.topmostParent ?? tab
        const position = this.app.tabs.indexOf(root) + 1
        const pane = root instanceof SplitTabComponent ? root.getAllTabs().indexOf(tab) + 1 : 0
        return `${pane ? `Tab ${position}, pane ${pane}` : `Tab ${position}`} — ${quickCommandTargetLabel(tab.profile.type, tab.profile.name, tab.displayTitle, tab.quickCommandEndpoint)}`
    }

    async modify (item: WorkspaceQuickBarItem, heldOpeningKey?: string): Promise<void> {
        if (this.modifying || this.config.store.commandBlacklist?.includes('terminal:manage-quickbar') ||
            (this.selectedGroup !== null && item.group !== this.selectedGroup)) { return }
        const original = this.config.store.terminal.quickCommands
        const groups = parseEditableQuickCommandGroups(original)
        const notifications = this.injector.get(NotificationsService)
        const name = (s: string) => s.trim().toLowerCase()
        const matches = groups?.filter(group => name(group.title) === name(item.group))
        const group = matches?.length === 1 ? matches[0] : undefined
        const commands = group?.commands.filter(command => name(command.title) === name(item.title))
        const command = commands?.length === 1 ? commands[0] : undefined
        if (!groups || !group || !command || group.title !== item.group || command.title !== item.title ||
            command.text !== item.text || command.appendCR !== item.appendCR || (command.escaped === true) !== (item.escaped === true)) {
            notifications.notice('Saved command changed or its name is ambiguous. Open Edit QuickBar to review.')
            return
        }
        const snapshot = JSON.stringify(original)
        const groupIndex = groups.indexOf(group), commandIndex = group.commands.indexOf(command)
        this.modifying = true
        try {
            let dialog: QuickBarCommandEditorModalComponent|undefined
            const modal = this.injector.get(NgbModal).open(QuickBarCommandEditorModalComponent, {
                keyboard: false, backdrop: 'static', beforeDismiss: () => dialog?.canDismiss() ?? true,
            })
            const editor: QuickBarCommandEditorModalComponent = modal.componentInstance
            dialog = editor
            editor.groupTitle = group.title
            editor.originalTitle = command.title
            editor.command = { ...command }
            // Transfer every locally held pencil key atomically to the actual
            // editor. If validation/open failed, the pencil guard stays active.
            const held = new Set(this.heldPencilKeys)
            if (heldOpeningKey) held.add(heldOpeningKey)
            if (held.size) {
                editor.retainOpeningKeys(held)
                this.releasePencilKeys()
            }
            const result = await modal.result.catch(() => null)
            if (!result) { return }
            const remove = result === 'remove'
            if (this.config.store.commandBlacklist?.includes('terminal:manage-quickbar') ||
                JSON.stringify(this.config.store.terminal.quickCommands) !== snapshot) {
                notifications.notice('Saved command changed while editing. Reopen the editor before saving.')
                return
            }
            // Preserve exact unrelated raw config entries and field presence.
            const next = JSON.parse(snapshot)
            if (remove) {
                next[groupIndex].commands.splice(commandIndex, 1)
            } else {
                const approved = parseEditableQuickCommandGroups([{ title: group.title, commands: [result] }])?.[0]?.commands[0]
                if (!approved || /[\ud800-\udfff]/u.test(approved.title) || /[\ud800-\udfff]/u.test(approved.text)) {
                    notifications.notice('Saved command changed while editing. Reopen the editor before saving.')
                    return
                }
                if (group.commands.some(other => other !== command && name(other.title) === name(approved.title))) {
                    notifications.notice('Another command in this group already uses that name. No change saved.')
                    return
                }
                next[groupIndex].commands[commandIndex] = approved
            }
            this.config.store.terminal.quickCommands = next
            await this.config.save()
        } finally {
            this.modifying = false
        }
    }

    async activate (item: WorkspaceQuickBarItem): Promise<void> {
        const selection = this.selectedGroup
        if (selection !== null && item.group !== selection) { return }
        const tab = this.terminal
        if (tab?.canSendQuickCommand && tab.workspaceQuickBarCommand) {
            // The existing toolbar revalidates the configured item and captures the target
            // synchronously, before displaying the same explicit confirmation.
            await tab.workspaceQuickBarCommand(item)
        }
    }
}
