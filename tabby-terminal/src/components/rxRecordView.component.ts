import { AfterViewInit, Component, ElementRef, EventEmitter, HostListener, Input, NgZone, OnDestroy, OnInit, Output, ViewChild } from '@angular/core'
import { Subscription } from 'rxjs'
import type { BaseTerminalTabComponent } from '../api/baseTerminalTab.component'
import type { BaseSession } from '../session'
import { RxRecordCapture, RxRecordMatch, findRxRecords } from '../recording/rxRecordTimeline'

// If an external tab close destroys the reader while a local key is held,
// retain only that bounded key quarantine (no component/session references).
// A witnessed release or fresh same-key stroke retires it; never consume an
// unrelated key or a deliberate fresh terminal keystroke.
const orphanedRXKeys = new Set<string>()
function guardOrphanedRXKey (event: KeyboardEvent): void {
    if (!orphanedRXKeys.has(event.key)) return
    const release = event.isTrusted && (event.type === 'keyup' || !event.repeat)
    if (release) {
        orphanedRXKeys.delete(event.key)
        if (!orphanedRXKeys.size) {
            document.removeEventListener('keydown', guardOrphanedRXKey, true)
            document.removeEventListener('keyup', guardOrphanedRXKey, true)
        }
        if (event.type === 'keydown') return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
}
function quarantineRXKeys (keys: Set<string>): void {
    if (!keys.size) return
    if (!orphanedRXKeys.size) {
        document.addEventListener('keydown', guardOrphanedRXKey, true)
        document.addEventListener('keyup', guardOrphanedRXKey, true)
    }
    keys.forEach(key => orphanedRXKeys.add(key))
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
    private pendingClosingKey?: {target: HTMLElement, key: string}
    private readonly outsideKeyGuard = (event: KeyboardEvent): void => {
        if (event.target instanceof Node && this.element.nativeElement.contains(event.target) || !this.heldClosingKeys.has(event.key)) return
        // Focus may move into an actual terminal before the held local key
        // is released. Capture repeats/releases before xterm's key handler.
        if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
            this.releaseClosingKey(event.key)
            this.pendingClosingKey = undefined
            if (event.type === 'keydown') return
        }
        event.preventDefault()
        event.stopImmediatePropagation()
    }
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
        // Explicit non-replayed transport ingress, not mixed display output.
        this.zone.runOutsideAngular(() => {
            this.bindSession(this.tab.session)
            this.subscriptions.add(this.tab.sessionChanged$.subscribe(session => this.zone.run(() => {
                this.bindSession(session)
                this.timeline.reset()
                this.generation++
                // Never retain a prior session's query or match offsets.
                this.findQuery = ''
                this.findMatchCase = false
                this.refresh(true)
            })))
            this.timer = setInterval(() => {
                if (this.destroyed || this.findOpen || !this.element.nativeElement.getClientRects().length || document.activeElement === this.records?.nativeElement || this.lastRevision === this.timeline.revision) return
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
        const follow = box && (box.scrollHeight - box.clientHeight - box.scrollTop < 4)
        this.snapshot = this.timeline.snapshot()
        this.lastRevision = this.timeline.revision
        if (this.findOpen) this.updateFind()
        // Only the viewer's own scroll area follows the tail. Never scroll xterm.
        if (follow && box && document.activeElement !== box) requestAnimationFrame(() => {
            if (!this.destroyed && document.activeElement !== box) box.scrollTop = box.scrollHeight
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

    private holdClosingKey (key: string): void {
        if (!this.heldClosingKeys.size) {
            document.addEventListener('keydown', this.outsideKeyGuard, true)
            document.addEventListener('keyup', this.outsideKeyGuard, true)
        }
        this.heldClosingKeys.add(key)
    }

    private releaseClosingKey (key: string): void {
        this.heldClosingKeys.delete(key)
        if (!this.heldClosingKeys.size) this.removeOutsideGuard()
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
        if (['Escape', 'Enter', ' '].includes(event.key)) {
            // Even Enter/Space on readonly text can still be held when a
            // different key or mouse click requests Close.
            const action = event.key === 'Escape' || target instanceof HTMLButtonElement || (event.key === 'Enter' && target === this.findInput?.nativeElement)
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
    }

    @HostListener('focusout') onFocusOut (): void { this.pendingClosingKey = undefined }
    @HostListener('window:blur') onWindowBlur (): void { this.pendingClosingKey = undefined }

    ngOnDestroy (): void {
        this.destroyed = true
        this.pendingClosingKey = undefined
        this.removeOutsideGuard()
        quarantineRXKeys(this.heldClosingKeys)
        this.heldClosingKeys.clear()
        this.subscriptions.unsubscribe()
        this.receiveSubscription?.unsubscribe()
        if (this.timer !== undefined) clearInterval(this.timer)
        this.timeline.reset()
        this.findQuery = ''
        this.findMatches = []
    }
}
