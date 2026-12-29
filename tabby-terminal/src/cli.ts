import shellQuote from 'shell-quote'
import { Injectable } from '@angular/core'
import { CLIHandler, CLIEvent, AppService, HostWindowService, TranslateService, PlatformService, SplitTabComponent } from 'tabby-core'
import { BaseTerminalTabComponent } from './api/baseTerminalTab.component'

@Injectable()
export class TerminalCLIHandler extends CLIHandler {
    firstMatchOnly = true
    priority = 0

    constructor (
        private app: AppService,
        private hostWindow: HostWindowService,
        private platform: PlatformService,
        private translate: TranslateService,
    ) {
        super()
    }

    async handle (event: CLIEvent): Promise<boolean> {
        const op = event.argv._[0]

        if (op === 'paste') {
            const active = this.app.activeTab
            const target = active instanceof SplitTabComponent ? active.getFocusedTab() : active
            if (!(target instanceof BaseTerminalTabComponent) || !target.session || target.logBrowseMode) return true
            const session = target.session
            const inputGeneration = target.inputSafetyGeneration

            let text = event.argv.text!
            if (event.argv.escape!) {
                text = shellQuote.quote([text])
            }

            // A CLI prompt is tied to the original terminal and session, including
            // transient changes away and back while the native dialog is open.
            let invalidated = false
            const subscriptions = [
                this.app.activeTabChange$.subscribe(tab => {
                    if (tab !== active) invalidated = true
                }),
                target.sessionChanged$.subscribe(current => {
                    if (current !== session) invalidated = true
                }),
                target.destroyed$.subscribe(() => { invalidated = true }),
                session.closed$.subscribe(() => { invalidated = true }),
            ]
            if (active instanceof SplitTabComponent) {
                subscriptions.push(
                    active.focusChanged$.subscribe(tab => { if (tab !== target) invalidated = true }),
                    active.tabRemoved$.subscribe(tab => { if (tab === target) invalidated = true }),
                    active.destroyed$.subscribe(() => { invalidated = true }),
                )
            }
            try {
                let response: number|undefined
                try {
                    response = (await this.platform.showMessageBox({
                        type: 'warning',
                        message: this.translate.instant(`Paste "{text}"?`, { text }),
                        buttons: [
                            this.translate.instant('Paste'),
                            this.translate.instant('Cancel'),
                        ],
                        defaultId: 1,
                        cancelId: 1,
                    }))?.response
                } catch {
                    return true
                }

                if (response === 0 && !invalidated && this.app.activeTab === active &&
                    (!(active instanceof SplitTabComponent) || (active.getFocusedTab() === target && active.getAllTabs().includes(target))) &&
                    target.session === session && session.open && !target.logBrowseMode && target.inputSafetyGeneration === inputGeneration) {
                    target.sendInput(text)
                    this.hostWindow.bringToFront()
                }
                return true
            } finally {
                subscriptions.forEach(subscription => subscription.unsubscribe())
            }
        }

        return false
    }
}
