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

            let text = event.argv.text
            if (typeof text !== 'string') return true
            if (event.argv.escape!) {
                text = shellQuote.quote([text])
            }

            // Never hide terminal-control bytes in the native prompt's main
            // label. Ordinary short commands retain their familiar preview.
            const hasControls = /[\x00-\x1F\x7F-\x9F]/.test(text)
            const needsDetail = hasControls || text.length > 1000
            let preview = text.slice(0, 1000)
            // Keep a Unicode code point intact at the preview boundary.
            if (preview.length < text.length && /[\uD800-\uDBFF]$/.test(preview)) {
                preview = preview.slice(0, -1)
            }
            const omittedBytes = Buffer.byteLength(text.slice(preview.length), 'utf8')
            if (hasControls) {
                preview = preview.replace(/[\x00-\x1F\x7F-\x9F\\]/g, c => c === '\\' ? '\\\\' :
                    '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'))
            }
            const detail = omittedBytes
                ? this.translate.instant('Preview truncated: {count} UTF-8 bytes omitted. The entire text will be pasted.', { count: omittedBytes }) + '\n\n' + preview
                : preview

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
                        message: needsDetail
                            ? this.translate.instant(hasControls ? 'Paste text containing control characters?' : 'Paste this text?')
                            : this.translate.instant(`Paste "{text}"?`, { text }),
                        ...(needsDetail ? { detail } : {}),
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
