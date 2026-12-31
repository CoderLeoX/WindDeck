import { Component, Input, ViewChild, ElementRef, HostListener, OnInit, OnDestroy } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'

export interface SaveLayoutFolder { id: string, name: string }
export interface SaveLayoutSelection { name: string, group: string }

// An external forced close can destroy the dialog before the user releases
// a local closing key. Keep only bounded key names (no component references)
// until that key's real release or a fresh same-key stroke is witnessed.
const orphanedLayoutKeys = new Set<string>()
function guardOrphanedLayoutKey (event: KeyboardEvent): void {
    if (!orphanedLayoutKeys.has(event.key)) { return }
    if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
        orphanedLayoutKeys.delete(event.key)
        if (!orphanedLayoutKeys.size) {
            document.removeEventListener('keydown', guardOrphanedLayoutKey, true)
            document.removeEventListener('keyup', guardOrphanedLayoutKey, true)
        }
        if (event.type === 'keydown') { return }
    }
    event.preventDefault()
    event.stopImmediatePropagation()
}

function quarantineLayoutKeys (keys: Set<string>): void {
    if (!keys.size) { return }
    if (!orphanedLayoutKeys.size) {
        document.addEventListener('keydown', guardOrphanedLayoutKey, true)
        document.addEventListener('keyup', guardOrphanedLayoutKey, true)
    }
    keys.forEach(key => orphanedLayoutKeys.add(key))
}

/** @hidden */
@Component({
    selector: 'save-layout-modal',
    templateUrl: './saveLayoutModal.component.pug',
})
export class SaveLayoutModalComponent implements OnInit, OnDestroy {
    @Input() folders: SaveLayoutFolder[] = []
    name = ''
    group = ''
    @ViewChild('nameInput') nameInput: ElementRef<HTMLInputElement>
    private readonly heldClosingKeys = new Set<string>()
    private pendingKey: { target: HTMLElement, key: string }|null = null

    constructor (private modal: NgbActiveModal, private host: ElementRef<HTMLElement>) { }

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
        if (!event.isTrusted) { this.pendingKey = null; event.preventDefault(); return }
        // A fresh stroke can re-arm only its own key. Another key's
        // release may have been lost while the window was blurred.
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
        if (!event.isTrusted && ['Escape', 'Enter', ' '].includes(event.key)) { this.pendingKey = null; event.preventDefault(); return }
        if (!this.heldClosingKeys.delete(event.key)) { return }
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

    // Scope this capture listener to the dialog's lifetime. If the enclosing
    // modal or a racing focus restoration takes focus, closing keys still
    // belong to the dialog and must not reach the terminal before keyup.
    private readonly outsideClosingKey = (event: KeyboardEvent): void => {
        if (event.target instanceof Node && this.host.nativeElement.contains(event.target) ||
            !['Escape', 'Enter', ' '].includes(event.key)) { return }
        event.preventDefault()
        event.stopImmediatePropagation()
        this.pendingKey = null
        if (!event.isTrusted) { return }
        if (event.type === 'keydown') {
            this.heldClosingKeys.add(event.key)
        } else {
            this.heldClosingKeys.delete(event.key)
        }
    }

    ngOnInit (): void {
        document.addEventListener('keydown', this.outsideClosingKey, true)
        document.addEventListener('keyup', this.outsideClosingKey, true)
    }

    ngOnDestroy (): void {
        document.removeEventListener('keydown', this.outsideClosingKey, true)
        document.removeEventListener('keyup', this.outsideClosingKey, true)
        quarantineLayoutKeys(this.heldClosingKeys)
    }

    @HostListener('window:blur') onWindowBlur (): void {
        // Only a witnessed release or fresh stroke of the SAME key can
        // retire its state. Never clear other held keys after window blur.
        this.pendingKey = null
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
