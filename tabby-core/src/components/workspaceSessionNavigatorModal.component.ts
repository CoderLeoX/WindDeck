import { Component, ElementRef, HostListener, Input, OnDestroy, OnInit, ViewChild } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import type { BaseTabComponent } from './baseTab.component'
import { NavigatorFolder, NavigatorRow, NavigatorScope, navigatorConnectAddress, navigatorScopeMatches } from './workspaceSessionNavigator'
import { WorkspaceNavigatorKeyboard } from './workspaceNavigatorKeyboard'

export interface WorkspaceNavigatorSelection {
    row: NavigatorRow<BaseTabComponent>
    scope: NavigatorScope
    action?: 'connect'
}

@Component({
    selector: 'workspace-session-navigator-modal',
    templateUrl: './workspaceSessionNavigatorModal.component.pug',
    styleUrls: ['./openSessionFinderModal.component.scss'],
})
export class WorkspaceSessionNavigatorModalComponent implements OnInit, OnDestroy {
    @Input() rows: NavigatorRow<BaseTabComponent>[] = []
    @Input() protocol: 'ssh'|'serial' = 'ssh'
    @Input() folder?: NavigatorFolder
    @Input() scope: NavigatorScope = 'protocol'
    @Input() connectAllowed = false
    @ViewChild('search') search?: ElementRef<HTMLInputElement>
    query = ''
    private readonly keyboard: WorkspaceNavigatorKeyboard
    private selected = false

    constructor (private modal: NgbActiveModal, host: ElementRef<HTMLElement>) {
        this.keyboard = new WorkspaceNavigatorKeyboard(host.nativeElement, true)
    }

    ngOnInit (): void { this.keyboard.attach() }
    ngOnDestroy (): void { this.keyboard.destroy() }

    get filtered (): NavigatorRow<BaseTabComponent>[] {
        const terms = this.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
        return this.rows.filter(row => navigatorScopeMatches(row, this.scope, this.protocol, this.folder) &&
            terms.every(term => [row.title, row.protocol, row.folder?.path, row.endpoint, row.ordinal]
                .join(' ').toLowerCase().includes(term)))
    }

    get matches (): NavigatorRow<BaseTabComponent>[] { return this.filtered.slice(0, 200) }

    trackRow (_index: number, row: NavigatorRow<BaseTabComponent>): NavigatorRow<BaseTabComponent> { return row }

    canConnect (row: NavigatorRow<BaseTabComponent>): boolean {
        return this.connectAllowed && navigatorConnectAddress(row) !== null
    }

    choose (row: NavigatorRow<BaseTabComponent>, action?: 'connect'): void {
        if (!this.canDismiss() || this.selected || !row.enabled || !this.matches.includes(row) ||
            (action === 'connect' && !this.canConnect(row))) { return }
        this.selected = true
        const result: WorkspaceNavigatorSelection = { row, scope: this.scope, ...(action === 'connect' ? { action } : {}) }
        this.modal.close(result)
    }

    canDismiss (): boolean {
        if (!this.keyboard.idle) { this.keyboard.invalidate(); return false }
        return true
    }

    cancel (): void { if (this.canDismiss()) { this.modal.dismiss() } }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void {
        this.keyboard.down(event)
        if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey ||
            event.metaKey || event.shiftKey || !['ArrowDown', 'ArrowUp'].includes(event.key)) { return }
        const target = event.target
        if (!(target instanceof HTMLElement) || target !== document.activeElement ||
            (target !== this.search?.nativeElement && !target.matches('.workspace-navigator-row'))) { return }
        const buttons = Array.from(target.closest('workspace-session-navigator-modal')?.querySelectorAll<HTMLButtonElement>('.workspace-navigator-row:not(:disabled)') ?? [])
        const index = buttons.indexOf(target as HTMLButtonElement)
        const down = event.key === 'ArrowDown'
        const next = index < 0 ? buttons[down ? 0 : buttons.length - 1] : buttons[index + (down ? 1 : -1)]
        event.preventDefault()
        this.keyboard.invalidate()
        if (next) { next.focus() } else if (index >= 0) { this.search?.nativeElement.focus() }
    }

    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        const target = this.keyboard.up(event)
        if (!target) { return }
        if (event.key === 'Escape') { this.cancel() }
        else if (target instanceof HTMLButtonElement && !target.disabled) { target.click() }
    }

    @HostListener('focusout') onFocusOut (): void { this.keyboard.invalidate() }
    @HostListener('window:blur') onWindowBlur (): void { this.keyboard.invalidate() }
}
