
import { Injectable } from '@angular/core'
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap'

import { SelectorModalComponent } from '../components/selectorModal.component'
import { HotkeysService } from './hotkeys.service'
import { SelectorOption } from '../api/selector'

@Injectable({ providedIn: 'root' })
export class SelectorService {
    private current: NgbModalRef|null = null

    get active (): boolean {
        return !!this.current
    }

    /** @hidden */
    private constructor (
        private ngbModal: NgbModal,
        private hotkeys: HotkeysService,
    ) { }

    show <T> (name: string, options: SelectorOption<T>[], keyboardScope?: { terminalSafeKeyboard: boolean }): Promise<T> {
        const terminalSafeKeyboard = keyboardScope?.terminalSafeKeyboard === true
        // The opener's key release is now modal-local, so discard any
        // partially recognized terminal chord before transferring focus.
        if (terminalSafeKeyboard) { this.hotkeys.clearCurrentKeystrokes() }
        const modal = terminalSafeKeyboard
            ? this.ngbModal.open(SelectorModalComponent, { keyboard: false, backdrop: 'static' })
            : this.ngbModal.open(SelectorModalComponent)
        this.current = modal
        const clearCurrent = () => {
            if (this.current === modal) {
                if (terminalSafeKeyboard) { this.hotkeys.clearCurrentKeystrokes() }
                this.current = null
            }
        }
        modal.result.then(clearCurrent, clearCurrent)
        const instance: SelectorModalComponent<T> = modal.componentInstance
        instance.name = name
        instance.options = options
        instance.terminalSafeKeyboard = terminalSafeKeyboard
        return modal.result as Promise<T>
    }
}
