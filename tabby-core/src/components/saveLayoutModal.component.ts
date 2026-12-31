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
    private heldClosingKeys = new Set<string>()
    private releaseUncertain = false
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
        const closingKey = ['Escape', 'Enter', ' '].includes(event.key)
        if (!closingKey) { return }
        // Track even native select Enter / text Space, but leave their normal
        // editing behavior intact. No other action may close while they are held.
        if (!event.repeat && this.releaseUncertain) {
            this.heldClosingKeys.clear()
            this.releaseUncertain = false
        }
        this.heldClosingKeys.add(event.key)
        const action = event.key === 'Escape' ||
            (event.key === 'Enter' && !target.matches('select')) ||
            (event.key === ' ' && target.matches('button'))
        const previouslyPrevented = event.defaultPrevented
        if (action) { event.preventDefault() }
        if (event.repeat) { return }
        this.pendingKey = !action || previouslyPrevented || event.isComposing || this.heldClosingKeys.size !== 1 ||
            event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            target !== document.activeElement ? null : { target, key: event.key }
    }

    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        event.stopPropagation()
        if (!this.heldClosingKeys.delete(event.key)) { return }
        if (!this.heldClosingKeys.size) { this.releaseUncertain = false }
        const pending = this.pendingKey
        this.pendingKey = null
        if (!pending || pending.key !== event.key) { return }
        if (event.isComposing || event.defaultPrevented) { return }
        event.preventDefault()
        if (this.heldClosingKeys.size || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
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

    @HostListener('document:keyup', ['$event']) onOutsideKeyUp (event: KeyboardEvent): void {
        if (this.heldClosingKeys.delete(event.key)) {
            if (!this.heldClosingKeys.size) { this.releaseUncertain = false }
            this.pendingKey = null
            event.preventDefault()
            event.stopPropagation()
        }
    }

    @HostListener('window:blur') onWindowBlur (): void {
        this.pendingKey = null
        this.releaseUncertain = this.heldClosingKeys.size > 0
    }

    @HostListener('focusout') onFocusOut (): void { this.pendingKey = null }

    canDismiss (): boolean {
        if (this.heldClosingKeys.size) { this.pendingKey = null; return false }
        return true
    }

    save (): void {
        if (!this.canDismiss()) { return }
        if (this.valid) {
            const result: SaveLayoutSelection = { name: this.name.trim(), group: this.group }
            this.modal.close(result)
        }
    }

    cancel (): void {
        if (this.canDismiss()) { this.modal.dismiss() }
    }
}
