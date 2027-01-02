/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { Component, HostListener, Input } from '@angular/core'
import { AppService, ConfigService, NotificationsService, PlatformService, SelectorService, SplitTabComponent, TranslateService } from 'tabby-core'
import { BaseTerminalTabComponent } from '../api/baseTerminalTab.component'
import { captureQuickCommandTarget, matchingQuickCommand, normalizeQuickCommands, QuickCommand, quickCommandPreview, quickCommandTargetLabel } from '../quickCommands'

/** @hidden */
@Component({
    selector: 'terminal-toolbar',
    templateUrl: './terminalToolbar.component.pug',
    styleUrls: ['./terminalToolbar.component.scss'],
})
export class TerminalToolbarComponent {
    @Input() tab: BaseTerminalTabComponent<any>
    private quickBarOpen = false
    private readonly workspaceQuickBar = () => this.openQuickBar()
    private readonly workspaceQuickBarCommand = (command: QuickCommand) => this.openQuickBar(command)

    constructor (
        private app: AppService,
        private config: ConfigService,
        private selector: SelectorService,
        private platform: PlatformService,
        private translate: TranslateService,
        private notifications: NotificationsService,
    ) { }

    ngOnInit (): void {
        this.tab.workspaceQuickBar = this.workspaceQuickBar
        this.tab.workspaceQuickBarCommand = this.workspaceQuickBarCommand
    }

    ngOnDestroy (): void {
        if (this.tab.workspaceQuickBar === this.workspaceQuickBar) {
            this.tab.workspaceQuickBar = undefined
        }
        if (this.tab.workspaceQuickBarCommand === this.workspaceQuickBarCommand) {
            this.tab.workspaceQuickBarCommand = undefined
        }
    }

    get quickCommands (): QuickCommand[] {
        return normalizeQuickCommands(this.config.store.terminal.quickCommands)
    }

    private currentTerminal (): BaseTerminalTabComponent<any>|null {
        const active = this.app.activeTab
        const focused = active instanceof SplitTabComponent ? active.getFocusedTab() : active
        return focused instanceof BaseTerminalTabComponent ? focused : null
    }

    private quickBarTargetLabel (tab: BaseTerminalTabComponent<any>): string {
        const root = tab.topmostParent ?? tab
        const position = this.app.tabs.indexOf(root) + 1
        const pane = root instanceof SplitTabComponent ? root.getAllTabs().indexOf(tab) + 1 : 0
        const location = pane ? `Tab ${position}, pane ${pane}` : `Tab ${position}`
        return `${location} — ${quickCommandTargetLabel(tab.profile.type, tab.profile.name, tab.displayTitle, tab.quickCommandEndpoint)}`
    }

    private get quickBarEnabled (): boolean {
        return !this.config.store.commandBlacklist?.includes('terminal:quickbar')
    }

    get quickBarAvailable (): boolean {
        return this.quickBarEnabled && !this.quickBarOpen && this.tab?.canSendQuickCommand === true && this.currentTerminal() === this.tab
    }

    async openQuickBar (selection?: QuickCommand): Promise<void> {
        if (!this.quickBarAvailable || this.selector.active) {
            return
        }
        const tab = this.tab
        let stale = false
        const target = captureQuickCommandTarget(tab, () => stale || !this.quickBarEnabled || this.tab !== tab ? null : this.currentTerminal())
        const commands = this.quickCommands
        if (!target || !commands.length) {
            return
        }
        this.quickBarOpen = true
        const label = this.quickBarTargetLabel(tab)
        // A target that loses focus or reconnects is stale even if it returns before confirmation.
        const subscriptions = [
            this.app.activeTabChange$.subscribe(() => { if (this.currentTerminal() !== tab) { stale = true } }),
            tab.blurred$.subscribe(() => { stale = true }),
            tab.sessionChanged$.subscribe(() => { stale = true }),
            tab.destroyed$.subscribe(() => { stale = true }),
        ]
        try {
            const command = selection ? matchingQuickCommand(commands, selection) : await this.selector.show<QuickCommand>(`QuickBar: ${label}`, commands.map(item => ({
                name: item.title,
                group: item.group,
                result: item,
            })), { terminalSafeKeyboard: true }).catch(() => null)
            if (!command || !commands.includes(command)) {
                return
            }
            if (!target.ready()) {
                this.notifications.notice('QuickBar cancelled: the selected terminal is no longer ready.')
                return
            }
            const choice = await this.platform.showMessageBox({
                type: 'warning',
                message: command.escaped ? 'Send interpreted escape sequence?' : command.appendCR ? 'Send command and Enter?' : 'Send text without Enter?',
                detail: `${this.quickBarTargetLabel(tab)}\n\n${quickCommandPreview(command)}\n\nConfirm the terminal is ready at the intended prompt, not asking for a password. Input is sent as one payload, with no waiting for prompts between commands.`,
                buttons: [this.translate.instant('Cancel'), this.translate.instant('Send')],
                defaultId: 0,
                cancelId: 0,
            }).catch(() => null)
            if (choice?.response === 1) {
                if (!matchingQuickCommand(this.quickCommands, command)) {
                    this.notifications.notice('QuickBar cancelled: the saved command changed.')
                    return
                }
                try {
                    if (!target.send(command, true)) {
                        this.notifications.notice('QuickBar cancelled: the selected terminal is no longer ready.')
                    }
                } catch {
                    // Do not retry a possibly partial input and do not log the command text.
                    this.notifications.error('QuickBar could not complete the terminal input.')
                }
            }
        } finally {
            subscriptions.forEach(subscription => subscription.unsubscribe())
            this.quickBarOpen = false
        }
    }

    onTabDragStart (): void {
        this.app.emitTabDragStarted(this.tab)
    }

    onTabDragEnd (): void {
        setTimeout(() => {
            this.app.emitTabDragEnded()
            this.app.emitTabsChanged()
        })
    }

    get shouldShowDragHandle (): boolean {
        return this.tab.topmostParent instanceof SplitTabComponent && this.tab.topmostParent.getAllTabs().length > 1
    }

    @HostListener('mouseenter') onMouseEnter () {
        this.tab.showToolbar()
    }

    @HostListener('mouseleave') onMouseLeave () {
        this.tab.hideToolbar()
    }
}
