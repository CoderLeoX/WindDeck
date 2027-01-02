import { Component, ChangeDetectorRef, ElementRef, HostListener, Input, ViewChild, inject } from '@angular/core'
import { SerialRecordingController } from '../recording/serialRecording'
import { LogTailPreview } from '../recording/logTailPreview'
import { findLogTailMatches, LogTailMatch } from '../recording/logTailFind'

// Physical key custody survives panel teardown without retaining a view/session.
const orphanedKeys = new Set<string>()
const modifiers = new Set(['Alt', 'AltGraph', 'Control', 'Meta', 'Shift', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock'])
function physicalKey (event: KeyboardEvent): string { return event.code && event.code !== 'Unidentified' ? event.code : event.key }
function guardOrphans (event: KeyboardEvent): void {
    const key = physicalKey(event)
    if (!orphanedKeys.has(key)) return
    if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
        orphanedKeys.delete(key)
        if (!orphanedKeys.size) {
            document.removeEventListener('keydown', guardOrphans, true)
            document.removeEventListener('keyup', guardOrphans, true)
        }
        if (event.type === 'keydown') return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
}

@Component({
    selector: 'log-tail-preview',
    templateUrl: './logTailPreview.component.pug',
    styles: [':host { display:block; min-width:0; } textarea { min-height:9rem; width:100%; resize:vertical; font-family:monospace; } .log-find-controls { display:flex; flex-wrap:wrap; gap:.25rem; align-items:center; } .log-find-controls input[type=text] { min-width:5rem; width:12rem; max-width:100%; }'],
})
export class LogTailPreviewComponent {
    private element = inject(ElementRef<HTMLElement>)
    private changeDetector = inject(ChangeDetectorRef)
    @ViewChild('textPreview') private textPreview?: ElementRef<HTMLTextAreaElement>
    @ViewChild('findInput') private findInput?: ElementRef<HTMLInputElement>
    preview?: LogTailPreview
    expanded = false
    findOpen = false
    findQuery = ''
    findMatchCase = false
    findMatches: LogTailMatch[] = []
    findCapped = false
    findIndex = -1
    jumpValue = ''
    scanStatus = ''
    private scanStatusPage?: number
    private activeScan?: LogTailPreview
    get scanning (): boolean { return !!this.activeScan && this.activeScan === this.preview }
    private currentRecording?: SerialRecordingController
    private snapshot?: LogTailPreview['result']
    private heldKeys = new Map<string, EventTarget>()
    private pending?: { key: string, target: HTMLElement }
    private outsideGuard = (event: KeyboardEvent): void => {
        const key = physicalKey(event)
        if (!this.heldKeys.has(key) || this.heldKeys.get(key) === event.target) return
        if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
            this.releaseKey(key)
            this.pending = undefined
            if (event.type === 'keydown') return
        }
        event.preventDefault()
        event.stopImmediatePropagation()
    }

    @Input() set recording (recording: SerialRecordingController) {
        this.preview?.close()
        this.currentRecording = recording
        this.preview = new LogTailPreview(recording)
        this.expanded = false
        this.resetFind()
    }

    ngDoCheck (): void {
        const result = this.preview?.result
        if (this.snapshot !== result) {
            this.jumpValue = result ? String(result.page+1) : ''
            if (result?.page !== this.scanStatusPage) this.scanStatus = ''
            if (this.snapshot && result && this.snapshot.anchor === result.anchor) {
                // An explicit adjacent page uses the same anchored current
                // file. Keep the local query, but never its previous offsets.
                this.snapshot = result
                this.pending = undefined
                this.updateFind()
            } else {
                this.resetFind()
                this.snapshot = result
            }
        }
    }

    private resetFind (): void {
        this.findOpen = false
        this.findQuery = ''
        this.findMatchCase = false
        this.findMatches = []
        this.findIndex = -1
        this.findCapped = false
        this.scanStatus = ''
        this.scanStatusPage = undefined
        this.snapshot = undefined
        this.pending = undefined
    }

    async toggle (): Promise<void> {
        if (!this.preview || !this.currentRecording) return
        this.expanded = !this.expanded
        this.resetFind()
        if (this.expanded) {
            await this.preview.refresh()
        } else {
            this.preview.close()
            this.preview = new LogTailPreview(this.currentRecording)
        }
    }

    async refresh (): Promise<void> {
        if (!this.preview || !this.expanded || this.preview.opening) return
        this.resetFind()
        await this.preview.refresh()
    }

    toggleFind (): void {
        if (!this.expanded || !this.preview?.result || this.preview.opening) return
        if (this.findOpen) this.resetFind()
        else {
            this.snapshot = this.preview.result
            this.findOpen = true
        }
    }

    setJumpValue (value: string): void {
        this.jumpValue = value
        this.changeDetector.detectChanges()
    }

    setFindQuery (value: string): void {
        if (this.scanning) return
        this.scanStatus = ''
        this.findQuery = value.slice(0, 128).split('').join('')
        this.updateFind()
    }

    setFindMatchCase (enabled: boolean): void {
        if (this.scanning) return
        this.scanStatus = ''
        this.findMatchCase = enabled
        this.updateFind()
    }

    canScan (direction: 'older'|'newer'): boolean {
        const preview = this.preview, result = preview?.result
        return !!preview && !!result && this.findOpen && !this.scanning &&
            preview.canScan(direction, this.findQuery, result.anchor)
    }

    async scanPages (direction: 'older'|'newer'): Promise<void> {
        const preview = this.preview, start = preview?.result
        if (!preview || !start || !this.canScan(direction)) return
        const query = this.findQuery, matchCase = this.findMatchCase
        this.activeScan = preview
        this.scanStatus = ''
        try {
            const progress = await preview.scan(direction, query, matchCase, start.anchor)
            // A closed/replaced/rotated preview cannot publish status or
            // select text in a different view, even if an I/O promise resolves.
            if (!progress || this.preview !== preview || !this.expanded || !this.findOpen ||
                preview.result?.anchor !== start.anchor || query !== this.findQuery || matchCase !== this.findMatchCase) return
            this.scanStatusPage = preview.result!.page
            this.scanStatus = progress.found ? `Match found after ${progress.examined} page(s)` :
                progress.exhausted ? `No match in ${progress.examined} page(s); reached this slice edge` :
                    `No match in ${progress.examined} page(s); continue to scan more`
        } finally {
            if (this.activeScan === preview) this.activeScan = undefined
        }
    }

    private updateFind (): void {
        this.findIndex = -1
        const result = this.preview?.result
        const matches = this.findOpen && result && result === this.snapshot
            ? findLogTailMatches(result.text, this.findQuery, this.findMatchCase) : { matches: [], capped: false }
        this.findMatches = matches.matches
        this.findCapped = matches.capped
    }

    navigateFind (step: 1|-1): void {
        const result = this.preview?.result
        const box = this.textPreview?.nativeElement
        if (!this.findOpen || this.preview?.opening || !result || result !== this.snapshot || !box || !box.getClientRects().length ||
            !this.element.nativeElement.contains(document.activeElement) || !this.findMatches.length ||
            box.value !== result.text.replace(/\r\n?/g, '\n')) return
        const count = this.findMatches.length
        this.findIndex = this.findIndex < 0 ? (step === 1 ? 0 : count-1) : (this.findIndex+count+step)%count
        const match = this.findMatches[this.findIndex]
        box.focus()
        box.setSelectionRange(match.start, match.end)
        const style = getComputedStyle(box)
        const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize)*1.2
        const prefix = box.value.slice(0, match.start)
        const row = prefix.split('\n').length - 1
        box.scrollTop = Math.max(0, (row+.5)*lineHeight - box.clientHeight/2)
        // Native selection also preserves exact Unicode offsets; horizontally
        // reveal the match using the textarea's monospace measurement.
        const canvas = document.createElement('canvas').getContext('2d')
        if (canvas) {
            canvas.font = style.font || `${style.fontSize} ${style.fontFamily}`
            box.scrollLeft = Math.max(0, canvas.measureText(prefix.slice(prefix.lastIndexOf('\n')+1)).width - box.clientWidth/2)
        }
    }

    private releaseKey (key: string): void {
        this.heldKeys.delete(key)
        if (!this.heldKeys.size) this.removeGuard()
    }

    private removeGuard (): void {
        document.removeEventListener('keydown', this.outsideGuard, true)
        document.removeEventListener('keyup', this.outsideGuard, true)
    }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void {
        event.stopPropagation()
        if (!event.isTrusted || !event.target || modifiers.has(event.key)) return
        const key = physicalKey(event)
        if (!key) return
        if (!this.heldKeys.size) {
            document.addEventListener('keydown', this.outsideGuard, true)
            document.addEventListener('keyup', this.outsideGuard, true)
        }
        this.heldKeys.set(key, event.target)
        const action = !event.isComposing && (event.target instanceof HTMLButtonElement && ['Enter',' '].includes(event.key) ||
            event.target instanceof HTMLInputElement && event.target.type === 'checkbox' && event.key === ' ' ||
            event.target === this.findInput?.nativeElement && event.key === 'Enter')
        const prevented = event.defaultPrevented
        if (action) event.preventDefault()
        if (!event.repeat) this.pending = action && !prevented && this.heldKeys.size === 1 &&
            !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && event.target instanceof HTMLElement &&
            event.target === document.activeElement ? {key, target: event.target} : undefined
    }

    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        event.stopPropagation()
        const key = physicalKey(event)
        if (!this.heldKeys.has(key)) return
        if (!event.isTrusted) { this.pending = undefined; return }
        this.releaseKey(key)
        const prevented = event.defaultPrevented
        // Native Space activates a checkbox/button on keyup, even after a
        // competing key invalidated our pending action. Suppress that default
        // before deciding whether to perform the sole explicit click.
        if (event.target instanceof HTMLButtonElement && ['Enter',' '].includes(event.key) ||
            event.target instanceof HTMLInputElement && event.target.type === 'checkbox' && event.key === ' ') event.preventDefault()
        const pending = this.pending
        this.pending = undefined
        if (!pending || pending.key !== key || this.heldKeys.size || prevented || event.isComposing ||
            event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || pending.target !== event.target ||
            pending.target !== document.activeElement || !pending.target.isConnected || !pending.target.getClientRects().length) return
        event.preventDefault()
        if (pending.target === this.findInput?.nativeElement) this.navigateFind(1)
        else if (pending.target instanceof HTMLButtonElement && !pending.target.disabled ||
            pending.target instanceof HTMLInputElement && !pending.target.disabled) pending.target.click()
    }

    @HostListener('focusout') onFocusOut (): void { this.pending = undefined }
    @HostListener('window:blur') onWindowBlur (): void { this.pending = undefined }

    ngOnDestroy (): void {
        this.preview?.close()
        this.resetFind()
        this.removeGuard()
        if (this.heldKeys.size) {
            if (!orphanedKeys.size) {
                document.addEventListener('keydown', guardOrphans, true)
                document.addEventListener('keyup', guardOrphans, true)
            }
            this.heldKeys.forEach((_, key) => orphanedKeys.add(key))
            this.heldKeys.clear()
        }
    }
}
