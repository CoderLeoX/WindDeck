import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { WINDTERM_IMPORT_MAX_BYTES, WindTermImportContext, WindTermImportParsed, WindTermImportPlan, WorkspaceNavigatorKeyboard, parseWindTermSessions, planWindTermImport } from 'tabby-core'

@Component({
    selector: 'windterm-session-import-modal',
    templateUrl: './windTermImportModal.component.pug',
})
export class WindTermImportModalComponent implements OnInit, OnDestroy {
    context: WindTermImportContext
    @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>
    parsed: WindTermImportParsed|null = null
    plan: WindTermImportPlan|null = null
    loading = false
    error = false
    private generation = 0
    private readonly keyboard: WorkspaceNavigatorKeyboard

    constructor (private modal: NgbActiveModal, host: ElementRef<HTMLElement>) {
        this.keyboard = new WorkspaceNavigatorKeyboard(host.nativeElement, true)
    }

    ngOnInit (): void { this.keyboard.attach() }
    ngOnDestroy (): void { this.generation++; this.keyboard.destroy() }

    chooseFile (): void {
        if (this.keyboard.idle && !this.loading) { this.fileInput?.nativeElement.click() }
    }

    async readFile (event: Event): Promise<void> {
        const input = event.target
        if (!(input instanceof HTMLInputElement)) { return }
        const generation = ++this.generation
        const file = input.files?.[0]
        input.value = ''
        if (!file) { return }
        this.plan = this.parsed = null
        this.error = false
        this.loading = true
        try {
            if (!file.size || file.size > WINDTERM_IMPORT_MAX_BYTES) { throw new Error('Invalid size') }
            const value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
            if (generation !== this.generation) { return }
            const parsed = parseWindTermSessions(value)
            const plan = parsed && planWindTermImport(parsed, this.context)
            if (!parsed || !plan) { throw new Error('Invalid sessions') }
            this.parsed = parsed
            this.plan = plan
        } catch {
            if (generation === this.generation) { this.error = true }
        } finally {
            if (generation === this.generation) { this.loading = false }
        }
    }

    get sshCount (): number { return this.plan?.rows.filter(row => row.type === 'ssh').length ?? 0 }
    get serialCount (): number { return this.plan?.rows.filter(row => row.type === 'serial').length ?? 0 }
    get conflictCount (): number { return this.plan?.issues.filter(issue => issue.reason === 'duplicate' || issue.reason === 'existing').length ?? 0 }

    canDismiss (): boolean {
        if (!this.keyboard.idle) { this.keyboard.invalidate(); return false }
        return true
    }

    cancel (): void { if (this.canDismiss()) { this.modal.dismiss() } }

    confirm (): void {
        if (this.canDismiss() && !this.loading && this.parsed && this.plan?.rows.length) { this.modal.close(this.parsed) }
    }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void { this.keyboard.down(event) }
    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        const target = this.keyboard.up(event)
        if (!target) { return }
        if (event.key === 'Escape') { this.cancel() }
        else if (target instanceof HTMLButtonElement && !target.disabled) { target.click() }
    }
    @HostListener('focusout') onFocusOut (): void { this.keyboard.invalidate() }
    @HostListener('window:blur') onWindowBlur (): void { this.keyboard.invalidate() }
}
