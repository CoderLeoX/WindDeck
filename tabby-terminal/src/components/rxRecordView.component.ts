import { AfterViewInit, Component, ElementRef, EventEmitter, HostListener, Input, NgZone, OnDestroy, OnInit, Output, ViewChild } from '@angular/core'
import { Subscription } from 'rxjs'
import type { BaseTerminalTabComponent } from '../api/baseTerminalTab.component'
import type { BaseSession } from '../session'
import { RxRecordCapture, RxRecordMatch, RxTimestampMode, findRxRecords } from '../recording/rxRecordTimeline'

// If an external tab close destroys the reader while a local key is held,
// retain only that bounded key quarantine (no component/session references).
// A witnessed release or fresh same-key stroke retires it; never consume an
// unrelated key or a deliberate fresh terminal keystroke.
// Pane-local display preference survives closing/reopening the reader, but
// no disk state, retained capture, or strong reference to a destroyed tab.
const rxTimestampPreferences = new WeakMap<BaseTerminalTabComponent<any>, RxTimestampMode>()
const orphanedRXKeys = new Set<string>()
const orphanedRXQueryKeys = new Set<string>()
const queryModifierKeys = new Set(['Alt', 'AltGraph', 'Control', 'Meta', 'Shift', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock'])
function queryPhysicalKey (event: KeyboardEvent): string {
    // Keyboard code remains stable if Shift/Ctrl is released before the
    // originally held input key. Older devices may only supply key.
    return event.code && event.code !== 'Unidentified' ? event.code : event.key
}
function guardOrphanedRXKey (event: KeyboardEvent): void {
    const physical = queryPhysicalKey(event)
    const closing = orphanedRXKeys.has(event.key)
    const query = orphanedRXQueryKeys.has(physical)
    if (!closing && !query) return
    const release = event.isTrusted && (event.type === 'keyup' || !event.repeat)
    if (release) {
        if (closing) orphanedRXKeys.delete(event.key)
        if (query) orphanedRXQueryKeys.delete(physical)
        if (!orphanedRXKeys.size && !orphanedRXQueryKeys.size) {
            document.removeEventListener('keydown', guardOrphanedRXKey, true)
            document.removeEventListener('keyup', guardOrphanedRXKey, true)
        }
        if (event.type === 'keydown') return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
}
function quarantineRXKeys (keys: Set<string>, queryKeys: Set<string>): void {
    if (!keys.size && !queryKeys.size) return
    if (!orphanedRXKeys.size && !orphanedRXQueryKeys.size) {
        document.addEventListener('keydown', guardOrphanedRXKey, true)
        document.addEventListener('keyup', guardOrphanedRXKey, true)
    }
    keys.forEach(key => orphanedRXKeys.add(key))
    queryKeys.forEach(key => orphanedRXQueryKeys.add(key))
}

/** User-opened, pane-local live record view. No terminal writes or screen mapping. */
@Component({
    selector: 'rx-record-view',
    templateUrl: './rxRecordView.component.pug',
    styleUrls: ['./rxRecordView.component.scss'],
})
export class RxRecordViewComponent implements OnInit, AfterViewInit, OnDestroy {
    @Input() tab: BaseTerminalTabComponent<any>
    @Output() close = new EventEmitter<void>()
    @ViewChild('records', { static: true }) records: ElementRef<HTMLTextAreaElement>
    @ViewChild('pauseButton', { static: true }) pauseButton: ElementRef<HTMLButtonElement>
    @ViewChild('findCase') private findCase?: ElementRef<HTMLInputElement>
    private findInput?: ElementRef<HTMLInputElement>
    @ViewChild('findInput') set mountedFindInput (input: ElementRef<HTMLInputElement>|undefined) {
        this.findInput = input
        // No deferred focus timer: a user-opened search may take focus only
        // while this same pane and its reader still own the active control.
        if (input && this.findOpen && this.tab.hasFocus && this.element.nativeElement.contains(document.activeElement)) input.nativeElement.focus()
    }

    private timeline = new RxRecordCapture()
    private receiveSubscription?: Subscription
    private readonly subscriptions = new Subscription()
    private timer?: ReturnType<typeof setInterval>
    private lastRevision = -1
    private destroyed = false
    private readonly heldClosingKeys = new Set<string>()
    private readonly heldQueryKeys = new Set<string>()
    private pendingClosingKey?: {target: HTMLElement, key: string}
    private readonly outsideKeyGuard = (event: KeyboardEvent): void => {
        const physical = queryPhysicalKey(event)
        const inReader = event.target instanceof Node && this.element.nativeElement.contains(event.target)
        const closing = !inReader && this.heldClosingKeys.has(event.key)
        const query = event.target !== this.findInput?.nativeElement && this.heldQueryKeys.has(physical)
        if (!closing && !query) return
        // A still-held query key must not repeat into another control/terminal
        // after focus changes, even if Find itself is hidden.
        if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
            if (closing) this.releaseClosingKey(event.key)
            if (query) this.releaseQueryKey(physical)
            this.pendingClosingKey = undefined
            if (event.type === 'keydown') return
        }
        event.preventDefault()
        event.stopImmediatePropagation()
    }
    timestampMode: RxTimestampMode = 'local'
    followView = true
    copyStatus = ''
    copying = false
    snapshot = this.timeline.snapshot()
    paused = false
    generation = 1
    findOpen = false
    findQuery = ''
    findMatchCase = false
    findMatches: RxRecordMatch[] = []
    findIndex = -1

    constructor (private zone: NgZone, private element: ElementRef<HTMLElement>) { }

    ngOnInit (): void {
        this.timestampMode = rxTimestampPreferences.get(this.tab) ?? 'local'
        // Explicit non-replayed transport ingress, not mixed display output.
        this.zone.runOutsideAngular(() => {
            this.bindSession(this.tab.session)
            this.subscriptions.add(this.tab.sessionChanged$.subscribe(session => this.zone.run(() => {
                this.bindSession(session)
                this.timeline.reset()
                this.generation++
                this.copyStatus = ''
                // Never retain a prior session's query or match offsets.
                this.findQuery = ''
                this.findMatchCase = false
                this.refresh(true)
            })))
            this.timer = setInterval(() => {
                if (this.destroyed || !this.followView || this.findOpen || !this.element.nativeElement.getClientRects().length || document.activeElement === this.records?.nativeElement || this.lastRevision === this.timeline.revision) return
                this.zone.run(() => this.refresh())
            }, 500)
        })
    }

    private bindSession (session: BaseSession|null): void {
        this.receiveSubscription?.unsubscribe()
        this.receiveSubscription = session?.receivedOutput$.subscribe(chunk => {
            if (!this.destroyed && this.tab.session === session) this.zone.runOutsideAngular(() => this.timeline.receive(chunk.data, chunk.receivedAt, chunk.omittedPrefixBytes))
        })
    }

    ngAfterViewInit (): void { if (this.tab.hasFocus) this.pauseButton.nativeElement.focus() }

    refresh (force = false): void {
        if (this.destroyed || (!force && this.lastRevision === this.timeline.revision)) return
        const box = this.records?.nativeElement
        const follow = this.followView && box && (box.scrollHeight - box.clientHeight - box.scrollTop < 4)
        this.snapshot = this.timeline.snapshot(this.timestampMode)
        this.lastRevision = this.timeline.revision
        if (this.findOpen) this.updateFind()
        // Only the viewer's own scroll area follows the tail. Never scroll xterm.
        if (follow && box && document.activeElement !== box) requestAnimationFrame(() => {
            if (!this.destroyed && this.followView && !this.findOpen && document.activeElement !== box) box.scrollTop = box.scrollHeight
        })
    }

    cycleTimestamp (): void {
        const modes: RxTimestampMode[] = ['local', 'utc', 'elapsed', 'hidden']
        this.timestampMode = modes[(modes.indexOf(this.timestampMode)+1) % modes.length]
        rxTimestampPreferences.set(this.tab, this.timestampMode)
        this.refresh(true)
    }

    async copyRecords (): Promise<void> {
        // Explicit local button only. Copy the visible immutable snapshot,
        // not live RX, selected terminal text or any durable disk log.
        const snapshot = this.snapshot
        const generation = this.generation
        if (!snapshot.records || this.destroyed || !this.tab.hasFocus || this.copying) return
        this.copying = true
        this.copyStatus = ''
        try {
            await navigator.clipboard.writeText(snapshot.text)
            if (!this.destroyed && generation === this.generation) this.copyStatus = `Copied ${snapshot.records} displayed records`
        } catch {
            if (!this.destroyed && generation === this.generation) this.copyStatus = 'Copy unavailable; select text and use the local copy shortcut'
        } finally {
            this.copying = false
        }
    }

    toggleFollowView (): void {
        this.followView = !this.followView
        if (!this.followView || this.findOpen) return
        this.refresh(true)
        const box = this.records?.nativeElement
        if (box) requestAnimationFrame(() => {
            if (!this.destroyed && this.followView && !this.findOpen &&
                document.activeElement !== box) box.scrollTop = box.scrollHeight
        })
    }

    toggleFind (): void {
        this.findOpen = !this.findOpen
        if (!this.findOpen) {
            this.findQuery = ''
            this.findMatchCase = false
        }
        this.updateFind()
    }

    setFindQuery (value: string): void {
        // HTML maxlength protects ordinary typing/paste; enforce the same
        // bound and detach storage even for a programmatically supplied value.
        this.findQuery = value.slice(0, 128).split('').join('')
        this.updateFind()
    }

    setFindMatchCase (matchCase: boolean): void {
        this.findMatchCase = matchCase
        this.updateFind()
    }

    private updateFind (): void {
        this.findIndex = -1
        this.findMatches = this.findOpen ? findRxRecords(this.snapshot.text, this.findQuery, this.findMatchCase) : []
    }

    navigateFind (step: 1|-1): void {
        const count = this.findMatches.length
        const box = this.records?.nativeElement
        if (!this.findOpen || !count || !box || !this.tab.hasFocus || box.value !== this.snapshot.text) return
        this.findIndex = this.findIndex < 0 ? (step === 1 ? 0 : count-1) : (this.findIndex+count+step) % count
        const match = this.findMatches[this.findIndex]
        // Select and reveal just this reader's complete timestamped record.
        // wrap=off and LF-only snapshot records make line indices stable.
        box.focus()
        box.setSelectionRange(match.start, match.end)
        const style = getComputedStyle(box)
        const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize)*1.2
        box.scrollTop = Math.max(0, (match.recordIndex+.5)*lineHeight - box.clientHeight/2)
        box.scrollLeft = 0
    }

    togglePause (): void {
        this.paused = !this.paused
        this.timeline.setPaused(this.paused)
        this.refresh(true)
    }

    private installOutsideGuard (): void {
        if (this.heldClosingKeys.size || this.heldQueryKeys.size) return
        document.addEventListener('keydown', this.outsideKeyGuard, true)
        document.addEventListener('keyup', this.outsideKeyGuard, true)
    }

    private holdClosingKey (key: string): void {
        this.installOutsideGuard()
        this.heldClosingKeys.add(key)
    }

    private releaseClosingKey (key: string): void {
        this.heldClosingKeys.delete(key)
        if (!this.heldClosingKeys.size && !this.heldQueryKeys.size) this.removeOutsideGuard()
    }

    private holdQueryKey (key: string): void {
        this.installOutsideGuard()
        this.heldQueryKeys.add(key)
    }

    private releaseQueryKey (key: string): void {
        if (this.heldQueryKeys.delete(key) && !this.heldClosingKeys.size && !this.heldQueryKeys.size) this.removeOutsideGuard()
    }

    private removeOutsideGuard (): void {
        document.removeEventListener('keydown', this.outsideKeyGuard, true)
        document.removeEventListener('keyup', this.outsideKeyGuard, true)
    }

    requestClose (): void {
        if (this.heldClosingKeys.size) { this.pendingClosingKey = undefined; return }
        this.close.emit()
    }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void {
        event.stopPropagation()
        const target = event.target
        if (event.isTrusted && target === this.findInput?.nativeElement && !queryModifierKeys.has(event.key) &&
            !['Escape', 'Enter', ' '].includes(event.key)) {
            const physical = queryPhysicalKey(event)
            if (physical) this.holdQueryKey(physical)
        }
        if (['Escape', 'Enter', ' '].includes(event.key)) {
            // Even Enter/Space on readonly text can still be held when a
            // different key or mouse click requests Close.
            const action = event.key === 'Escape' || target instanceof HTMLButtonElement ||
                (event.key === 'Enter' && target === this.findInput?.nativeElement) ||
                (event.key === ' ' && target === this.findCase?.nativeElement)
            const prevented = event.defaultPrevented
            if (action && !event.isComposing) event.preventDefault()
            if (!event.isTrusted) { this.pendingClosingKey = undefined; return }
            this.holdClosingKey(event.key)
            if (event.isComposing) { this.pendingClosingKey = undefined; return }
            if (event.repeat) return
            this.pendingClosingKey = action && !prevented && this.heldClosingKeys.size === 1 &&
                !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && target instanceof HTMLElement &&
                target === document.activeElement ? {target, key: event.key} : undefined
            return
        }
        if (event.isComposing) { this.pendingClosingKey = undefined; return }
        if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
            const controls = Array.from(this.element.nativeElement.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea'))
            const current = controls.indexOf(document.activeElement as HTMLElement)
            if (current >= 0 && controls.length) {
                event.preventDefault()
                controls[(current + controls.length + (event.shiftKey ? -1 : 1)) % controls.length].focus()
            }
        }
    }

    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        event.stopPropagation()
        if (event.isTrusted) this.releaseQueryKey(queryPhysicalKey(event))
        if (!this.heldClosingKeys.has(event.key)) return
        const prevented = event.defaultPrevented
        event.preventDefault()
        if (!event.isTrusted) { this.pendingClosingKey = undefined; return }
        this.releaseClosingKey(event.key)
        const pending = this.pendingClosingKey
        this.pendingClosingKey = undefined
        if (!pending || pending.key !== event.key || this.heldClosingKeys.size || prevented || event.isComposing ||
            event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || pending.target !== event.target ||
            pending.target !== document.activeElement || !pending.target.isConnected || !this.tab.hasFocus ||
            !this.element.nativeElement.getClientRects().length) return
        if (event.key === 'Escape') this.requestClose()
        else if (pending.target instanceof HTMLButtonElement && !pending.target.disabled) pending.target.click()
        else if (event.key === 'Enter' && pending.target === this.findInput?.nativeElement) this.navigateFind(1)
        else if (event.key === ' ' && this.findCase && pending.target === this.findCase.nativeElement && !this.findCase.nativeElement.disabled) this.findCase.nativeElement.click()
    }

    @HostListener('focusout') onFocusOut (): void { this.pendingClosingKey = undefined }
    @HostListener('window:blur') onWindowBlur (): void { this.pendingClosingKey = undefined }

    ngOnDestroy (): void {
        this.destroyed = true
        this.pendingClosingKey = undefined
        this.removeOutsideGuard()
        quarantineRXKeys(this.heldClosingKeys, this.heldQueryKeys)
        this.heldClosingKeys.clear()
        this.heldQueryKeys.clear()
        this.subscriptions.unsubscribe()
        this.receiveSubscription?.unsubscribe()
        if (this.timer !== undefined) clearInterval(this.timer)
        this.timeline.reset()
        this.findQuery = ''
        this.findMatches = []
    }
}
