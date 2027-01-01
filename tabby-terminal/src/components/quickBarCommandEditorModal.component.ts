import { Component, ElementRef, HostListener, OnInit, OnDestroy } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { EditableQuickCommand, encodeQuickBarMultiline, parseEditableQuickCommandGroups, quickCommandPreview, QuickBarLineEnding } from '../quickCommands'

// A forced modal destruction must not hand held local keys to xterm.
// Retire each physical key only on its own trusted release/new press.
const orphanedEditKeys = new Set<string>()
const keyIdentity = (event: KeyboardEvent) => event.code && event.code !== 'Unidentified' ? event.code : event.key
function guardOrphanedEditKey (event: KeyboardEvent): void {
    const id = keyIdentity(event)
    if (!orphanedEditKeys.has(id)) { return }
    if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
        orphanedEditKeys.delete(id)
        if (!orphanedEditKeys.size) {
            document.removeEventListener('keydown', guardOrphanedEditKey, true)
            document.removeEventListener('keyup', guardOrphanedEditKey, true)
        }
        if (event.type === 'keydown') { return }
    }
    event.preventDefault()
    event.stopImmediatePropagation()
}

@Component({
    selector: 'quickbar-command-editor',
    templateUrl: './quickBarCommandEditorModal.component.pug',
})
export class QuickBarCommandEditorModalComponent implements OnInit, OnDestroy {
    groupTitle = ''
    originalTitle = ''
    removeRequested = false
    multilineOpen = false
    multilineText = ''
    multilineEnding: QuickBarLineEnding|'' = ''
    command: EditableQuickCommand = { title: '', text: '', appendCR: false }
    private readonly heldKeys = new Set<string>()
    private pending: { id: string, key: string, target: HTMLElement }|null = null

    constructor (private modal: NgbActiveModal, private host: ElementRef<HTMLElement>) { }

    private get approved (): EditableQuickCommand|null {
        if (/[\ud800-\udfff]/u.test(this.command.title) || /[\ud800-\udfff]/u.test(this.command.text)) { return null }
        return parseEditableQuickCommandGroups([{ title: this.groupTitle, commands: [this.command] }])?.[0]?.commands[0] ?? null
    }

    get valid (): boolean { return this.approved !== null }

    get preview (): string {
        const command = this.approved
        return command ? quickCommandPreview({ ...command, group: this.groupTitle, escaped: command.escaped ? true : undefined }) : ''
    }

    get multilineDraft (): ReturnType<typeof encodeQuickBarMultiline> {
        return encodeQuickBarMultiline(this.multilineText, this.multilineEnding)
    }

    toggleMultiline (): void {
        if (!this.canDismiss() || this.removeRequested) { return }
        this.multilineOpen = !this.multilineOpen
        this.multilineText = ''
        this.multilineEnding = ''
    }

    applyMultiline (): void {
        const draft = this.multilineDraft
        if (!this.multilineOpen || this.removeRequested || !draft || !this.canDismiss()) { return }
        this.command.text = draft.text
        this.command.escaped = true
        this.command.appendCR = false
        this.toggleMultiline()
    }

    // Track all physically held editing keys. A button click must not remove
    // the dialog while a local character or closing key can still repeat.
    private readonly outsideKey = (event: KeyboardEvent): void => {
        if (event.target instanceof Node && this.host.nativeElement.contains(event.target)) { return }
        event.preventDefault()
        event.stopImmediatePropagation()
        this.pending = null
        if (!event.isTrusted) { return }
        if (event.type === 'keydown') this.heldKeys.add(keyIdentity(event))
        else this.heldKeys.delete(keyIdentity(event))
    }

    ngOnInit (): void {
        document.addEventListener('keydown', this.outsideKey, true)
        document.addEventListener('keyup', this.outsideKey, true)
    }

    ngOnDestroy (): void {
        document.removeEventListener('keydown', this.outsideKey, true)
        document.removeEventListener('keyup', this.outsideKey, true)
        if (this.heldKeys.size) {
            if (!orphanedEditKeys.size) {
                document.addEventListener('keydown', guardOrphanedEditKey, true)
                document.addEventListener('keyup', guardOrphanedEditKey, true)
            }
            this.heldKeys.forEach(key => orphanedEditKeys.add(key))
        }
    }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void {
        event.stopPropagation()
        const target = event.target
        const button = target instanceof HTMLButtonElement
        const multilineControl = this.multilineOpen && (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)
        const action = event.key === 'Escape' || event.key === 'Enter' && !multilineControl || event.key === ' ' && button
        if (!event.isTrusted) {
            this.pending = null
            if (action) event.preventDefault()
            return
        }
        const id = keyIdentity(event)
        this.heldKeys.add(id)
        const previouslyPrevented = event.defaultPrevented
        if (action) event.preventDefault()
        if (event.repeat) { return }
        this.pending = action && (event.key === 'Escape' || button) && !previouslyPrevented &&
            !event.isComposing && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
            this.heldKeys.size === 1 && target instanceof HTMLElement && target === document.activeElement
            ? { id, key: event.key, target } : null
    }

    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        event.stopPropagation()
        if (!event.isTrusted || !this.heldKeys.delete(keyIdentity(event))) { return }
        const pending = this.pending
        this.pending = null
        if (!pending || pending.id !== keyIdentity(event) || event.isComposing || event.defaultPrevented) { return }
        event.preventDefault()
        if (this.heldKeys.size || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            pending.target !== event.target || pending.target !== document.activeElement || !pending.target.isConnected) { return }
        if (pending.key === 'Escape') this.cancel()
        else if (pending.target instanceof HTMLButtonElement && !pending.target.disabled) pending.target.click()
    }

    @HostListener('focusout') onFocusOut (): void { this.pending = null }
    @HostListener('window:blur') onWindowBlur (): void { this.pending = null }

    retainOpeningKeys (keys: ReadonlySet<string>): void {
        // Ownership is transferred synchronously from the local pencil.
        keys.forEach(key => { if (key) this.heldKeys.add(key) })
    }

    canDismiss (): boolean {
        if (this.heldKeys.size) { this.pending = null; return false }
        return true
    }

    cancel (): void { if (this.canDismiss()) this.modal.dismiss() }

    save (): void {
        const approved = this.approved
        if (!this.canDismiss() || this.multilineOpen) { return }
        if (this.removeRequested) this.modal.close('remove')
        else if (approved) this.modal.close(approved)
    }
}
