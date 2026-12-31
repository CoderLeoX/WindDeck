
import { Injectable, Injector } from '@angular/core'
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
        private injector: Injector,
    ) { }

    show <T> (name: string, options: SelectorOption<T>[], keyboardScope?: { terminalSafeKeyboard: boolean }): Promise<T> {
        const terminalSafeKeyboard = keyboardScope?.terminalSafeKeyboard === true
        // The opener's key release is now modal-local, so discard any
        // partially recognized terminal chord before transferring focus.
        // ProfilesService is itself a HotkeyProvider dependency. Resolve hotkeys
        // only here, after bootstrap, to avoid eager circular DI/metadata.
        const hotkeys = terminalSafeKeyboard ? this.injector.get(HotkeysService) : null
        hotkeys?.clearCurrentKeystrokes()
        const modal = terminalSafeKeyboard
            ? this.ngbModal.open(SelectorModalComponent, { keyboard: false, backdrop: 'static' })
            : this.ngbModal.open(SelectorModalComponent)
        this.current = modal
        const clearCurrent = () => {
            if (this.current === modal) {
                hotkeys?.clearCurrentKeystrokes()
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
