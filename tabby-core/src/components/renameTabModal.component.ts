/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { Component, Input, ElementRef, ViewChild, HostListener } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'

/** @hidden */
@Component({
    selector: 'rename-tab-modal',
    templateUrl: './renameTabModal.component.pug',
})
export class RenameTabModalComponent {
    @Input() value: string
    @ViewChild('input') input: ElementRef<HTMLInputElement>
    private pendingKey: { target: HTMLElement, key: string }|null = null

    constructor (
        private modalInstance: NgbActiveModal,
    ) { }

    ngOnInit () {
        setTimeout(() => {
            this.input.nativeElement.focus()
            this.input.nativeElement.select()
        }, 250)
    }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void {
        event.stopPropagation()
        const target = event.target as HTMLElement
        const action = event.key === 'Enter' || event.key === 'Escape' ||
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
            pending.target !== event.target || pending.target !== document.activeElement) { return }
        if (event.key === 'Escape') {
            this.close()
        } else if (pending.target === this.input.nativeElement) {
            this.save()
        } else if (pending.target.matches('button')) {
            pending.target.click()
        }
    }

    @HostListener('focusout') onFocusOut (): void {
        this.pendingKey = null
    }

    save () {
        this.modalInstance.close(this.value)
    }

    close () {
        this.modalInstance.dismiss()
    }
}
