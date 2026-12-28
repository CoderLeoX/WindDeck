import { Injectable } from '@angular/core'
import { AppService, ConfigService, SplitTabComponent, WorkspaceQuickBarGroup, WorkspaceQuickBarItem, WorkspaceQuickBarProvider } from 'tabby-core'
import { BaseTerminalTabComponent } from '../api/baseTerminalTab.component'
import { normalizeQuickCommands, quickCommandTargetLabel } from '../quickCommands'

@Injectable({ providedIn: 'root' })
export class TerminalWorkspaceQuickBar extends WorkspaceQuickBarProvider {
    private cachedGroups: readonly WorkspaceQuickBarGroup[]|null = null

    constructor (private app: AppService, private config: ConfigService) {
        super()
        this.config.changed$.subscribe(() => { this.cachedGroups = null })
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

    async activate (item: WorkspaceQuickBarItem): Promise<void> {
        const tab = this.terminal
        if (tab?.canSendQuickCommand && tab.workspaceQuickBarCommand) {
            // The existing toolbar revalidates the configured item and captures the target
            // synchronously, before displaying the same explicit confirmation.
            await tab.workspaceQuickBarCommand(item)
        }
    }
}
