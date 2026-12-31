import { Component, Input, ViewChild, ElementRef, HostListener } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'

export interface SaveLayoutFolder { id: string, name: string }
export interface SaveLayoutSelection { name: string, group: string }

/** @hidden */
@Component({
    selector: 'save-layout-modal',
    templateUrl: './saveLayoutModal.component.pug',
})
export class SaveLayoutModalComponent {
    @Input() folders: SaveLayoutFolder[] = []
    name = ''
    group = ''
    @ViewChild('nameInput') nameInput: ElementRef<HTMLInputElement>
    private pendingKey: { target: HTMLElement, key: string }|null = null

    constructor (private modal: NgbActiveModal) { }

    get valid (): boolean {
        return this.name.trim().length > 0 && this.name.trim().length <= 128 &&
            (!this.group || this.folders.some(folder => folder.id === this.group))
    }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void {
        // Form-local editing and native select navigation must never reach a terminal.
        event.stopPropagation()
        const target = event.target as HTMLElement
        const action = event.key === 'Escape' ||
            (event.key === 'Enter' && !target.matches('select')) ||
            (event.key === ' ' && target.matches('button'))
        if (!action) { return }
        if (event.isComposing || event.defaultPrevented) {
            this.pendingKey = null
            return
        }
        event.preventDefault()
        if (event.repeat) { return }
        this.pendingKey = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            target !== document.activeElement ? null : { target, key: event.key }
    }

    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        event.stopPropagation()
        const pending = this.pendingKey
        if (!pending || pending.key !== event.key) { return }
        this.pendingKey = null
        if (event.isComposing || event.defaultPrevented) { return }
        event.preventDefault()
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            pending.target !== event.target || pending.target !== document.activeElement ||
            !pending.target.isConnected) { return }
        if (event.key === 'Escape') {
            this.cancel()
        } else if (pending.target === this.nameInput.nativeElement) {
            this.save()
        } else if (pending.target instanceof HTMLButtonElement && !pending.target.disabled) {
            pending.target.click()
        }
    }

    @HostListener('focusout') onFocusOut (): void { this.pendingKey = null }

    save (): void {
        if (this.valid) {
            const result: SaveLayoutSelection = { name: this.name.trim(), group: this.group }
            this.modal.close(result)
        }
    }

    cancel (): void { this.modal.dismiss() }
}
