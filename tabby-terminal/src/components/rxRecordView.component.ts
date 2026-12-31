import { AfterViewInit, Component, ElementRef, EventEmitter, HostListener, Input, NgZone, OnDestroy, OnInit, Output, ViewChild } from '@angular/core'
import { Subscription } from 'rxjs'
import type { BaseTerminalTabComponent } from '../api/baseTerminalTab.component'
import type { BaseSession } from '../session'
import { RxRecordCapture } from '../recording/rxRecordTimeline'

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
    private timeline = new RxRecordCapture()
    private receiveSubscription?: Subscription
    private readonly subscriptions = new Subscription()
    private timer?: ReturnType<typeof setInterval>
    private lastRevision = -1
    private destroyed = false
    private pendingButton?: {target: HTMLButtonElement, key: string}
    private pendingEscape?: EventTarget|null
    snapshot = this.timeline.snapshot()
    paused = false
    generation = 1

    constructor (private zone: NgZone, private element: ElementRef<HTMLElement>) { }

    ngOnInit (): void {
        // Explicit non-replayed transport ingress, not mixed display output.
        this.zone.runOutsideAngular(() => {
            this.bindSession(this.tab.session)
            this.subscriptions.add(this.tab.sessionChanged$.subscribe(session => this.zone.run(() => {
                this.bindSession(session)
                this.timeline.reset()
                this.generation++
                this.refresh(true)
            })))
            this.timer = setInterval(() => {
                if (this.destroyed || !this.element.nativeElement.getClientRects().length || document.activeElement === this.records?.nativeElement || this.lastRevision === this.timeline.revision) return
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
        // Only the viewer's own scroll area follows the tail. Never scroll xterm.
        if (follow && box && document.activeElement !== box) requestAnimationFrame(() => {
            if (!this.destroyed && document.activeElement !== box) box.scrollTop = box.scrollHeight
        })
    }

    togglePause (): void {
        this.paused = !this.paused
        this.timeline.setPaused(this.paused)
        this.refresh(true)
    }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void {
        event.stopPropagation()
        if (event.isComposing) { this.pendingEscape = undefined; this.pendingButton = undefined; return }
        if (event.key === 'Escape') {
            event.preventDefault()
            if (!event.repeat) this.pendingEscape = event.target
            return
        }
        if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
            const controls = Array.from(this.element.nativeElement.querySelectorAll<HTMLElement>('button:not(:disabled), textarea'))
            const current = controls.indexOf(document.activeElement as HTMLElement)
            if (current >= 0 && controls.length) {
                event.preventDefault()
                controls[(current + controls.length + (event.shiftKey ? -1 : 1)) % controls.length].focus()
            }
            return
        }
        if (!(event.target instanceof HTMLButtonElement) || !['Enter', ' '].includes(event.key)) return
        event.preventDefault()
        if (!event.repeat) this.pendingButton = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey ? {target: event.target, key: event.key} : undefined
    }

    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        event.stopPropagation()
        if (event.isComposing) { this.pendingEscape = undefined; this.pendingButton = undefined; return }
        if (event.key === 'Escape') {
            event.preventDefault()
            const pending = this.pendingEscape
            this.pendingEscape = undefined
            if (pending && pending === event.target && document.activeElement === event.target && this.tab.hasFocus && !!this.element.nativeElement.getClientRects().length) this.close.emit()
            return
        }
        if (!(event.target instanceof HTMLButtonElement) || !['Enter', ' '].includes(event.key)) return
        event.preventDefault()
        const pending = this.pendingButton
        this.pendingButton = undefined
        if (pending?.target === event.target && pending.key === event.key && event.target.isConnected && !event.target.disabled && document.activeElement === event.target && this.tab.hasFocus && !!this.element.nativeElement.getClientRects().length && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) event.target.click()
    }

    @HostListener('focusout') onFocusOut (): void { this.pendingButton = undefined; this.pendingEscape = undefined }

    ngOnDestroy (): void {
        this.destroyed = true
        this.subscriptions.unsubscribe()
        this.receiveSubscription?.unsubscribe()
        if (this.timer !== undefined) clearInterval(this.timer)
        this.timeline.reset()
    }
}
