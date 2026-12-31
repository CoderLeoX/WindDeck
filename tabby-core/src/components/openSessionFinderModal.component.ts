import { Component, ElementRef, HostListener, ViewChild } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import { TranslateService } from '@ngx-translate/core'
import { AppService } from '../services/app.service'
import { BaseTabComponent } from './baseTab.component'
import { SplitTabComponent } from './splitTab.component'
import type { PartialProfile, Profile } from '../api/profileProvider'
import { profileTreeEndpoint } from './profileTreeSearch'
import { filterOpenSessionEntries, getOpenSessions, OpenSessionAdapter, OpenSessionSearchEntry } from './profileTreeOpenSessions'

function profileOf (tab: BaseTabComponent): PartialProfile<Profile>|undefined {
    return (tab as BaseTabComponent & { profile?: PartialProfile<Profile> }).profile
}

/** Resolve the current pane identity, never its name or configured profile. */
export function openSessionFinderAdapter (translate: TranslateService): OpenSessionAdapter<BaseTabComponent> {
    return {
        leaves: root => root instanceof SplitTabComponent ? root.getAllTabs() : [root],
        focusedLeaf: root => root instanceof SplitTabComponent ? root.getFocusedTab() : root,
        isSession: tab => typeof profileOf(tab)?.type === 'string',
        title: tab => tab.displayTitle || translate.instant('Session'),
    }
}

@Component({
    selector: 'open-session-finder-modal',
    templateUrl: './openSessionFinderModal.component.pug',
    styleUrls: ['./openSessionFinderModal.component.scss'],
})
export class OpenSessionFinderModalComponent {
    query = ''
    @ViewChild('searchInput') private searchInput?: ElementRef<HTMLInputElement>
    private selecting = false
    private pendingEnter: BaseTabComponent|null = null
    private pendingQuery = ''
    private pendingButton: HTMLElement|null = null
    private pendingButtonKey = ''
    private pendingButtonTab: BaseTabComponent|null = null
    private readonly adapter: OpenSessionAdapter<BaseTabComponent>

    constructor (
        private app: AppService,
        private translate: TranslateService,
        private modal: NgbActiveModal,
    ) {
        this.adapter = openSessionFinderAdapter(this.translate)
    }

    get entries (): OpenSessionSearchEntry<BaseTabComponent>[] {
        return getOpenSessions(this.app.tabs, this.app.activeTab, this.adapter).map(entry => {
            const profile = profileOf(entry.tab)!
            const protocol = /^[a-z0-9_-]{1,32}$/i.test(profile.type) ? profile.type : 'terminal'
            let endpoint = ''
            try { endpoint = profileTreeEndpoint(protocol, profile.options) } catch { /* Invalid endpoints stay hidden. */ }
            return { ...entry, profileName: profile.name || '', protocol, endpoint }
        })
    }

    get matches (): OpenSessionSearchEntry<BaseTabComponent>[] {
        return filterOpenSessionEntries(this.entries, this.query)
    }

    trackOpenSession (_index: number, entry: OpenSessionSearchEntry<BaseTabComponent>): BaseTabComponent {
        return entry.tab
    }

    choose (entry: OpenSessionSearchEntry<BaseTabComponent>): void {
        // A closing or moved pane is re-resolved by exact object. A stale
        // rendered row can never select a differently opened same-title tab.
        const current = this.entries.find(item => item.tab === entry.tab)
        if (!this.selecting && current) {
            this.selecting = true
            this.modal.close(current.tab)
        }
    }

    onSearchEnterDown (event: KeyboardEvent): void {
        const target = event.currentTarget as HTMLInputElement|null
        if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey ||
            event.metaKey || event.shiftKey || !target || target !== document.activeElement || target.value !== this.query) { return }
        event.preventDefault()
        event.stopPropagation()
        if (event.repeat) { return }
        const matches = this.matches
        this.pendingEnter = this.query.trim() && matches.length === 1 ? matches[0].tab : null
        this.pendingQuery = this.query
    }

    onSearchEnterUp (event: KeyboardEvent): void {
        event.preventDefault()
        event.stopPropagation()
        const candidate = this.pendingEnter
        this.pendingEnter = null
        const target = event.currentTarget as HTMLInputElement|null
        if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            !candidate || !target || target !== document.activeElement || this.query !== this.pendingQuery ||
            target.value !== this.query) { return }
        const matches = this.matches
        // Select on release so a held Enter cannot leak into the terminal.
        // If the matched leaf closed or another one appeared, do nothing.
        if (matches.length === 1 && matches[0].tab === candidate) {
            this.choose(matches[0])
        }
    }

    navigateResults (event: KeyboardEvent): void {
        const current = event.currentTarget as HTMLElement|null
        if (event.defaultPrevented || event.isComposing || !current || current !== document.activeElement ||
            event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            !['ArrowDown', 'ArrowUp'].includes(event.key)) { return }
        event.preventDefault()
        event.stopPropagation()
        const rows = Array.from(current.closest('open-session-finder-modal')?.querySelectorAll<HTMLButtonElement>('.open-finder-row') ?? [])
        const index = rows.indexOf(current as HTMLButtonElement)
        const down = event.key === 'ArrowDown'
        const next = index < 0 ? rows[down ? 0 : rows.length - 1] : rows[index + (down ? 1 : -1)]
        // Move only DOM focus. Selection still requires an explicit click
        // or the existing guarded Enter/Space release on this live row.
        if (next) {
            this.pendingEnter = null
            this.pendingButton = null
            next.focus()
        } else if (index >= 0) {
            this.pendingButton = null
            this.searchInput?.nativeElement.focus()
        }
    }

    onButtonDown (event: KeyboardEvent, entry?: OpenSessionSearchEntry<BaseTabComponent>): void {
        const target = event.currentTarget as HTMLElement|null
        if (event.defaultPrevented || event.isComposing || !['Enter', ' '].includes(event.key) ||
            !target || target !== document.activeElement) { return }
        event.preventDefault()
        event.stopPropagation()
        if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) { return }
        this.pendingButton = target
        this.pendingButtonKey = event.key
        this.pendingButtonTab = entry?.tab ?? null
    }

    onButtonUp (event: KeyboardEvent, entry?: OpenSessionSearchEntry<BaseTabComponent>): void {
        if (!['Enter', ' '].includes(event.key) || event.isComposing) { return }
        event.preventDefault()
        event.stopPropagation()
        const target = this.pendingButton
        this.pendingButton = null
        if (!target || target !== event.currentTarget || target !== document.activeElement || event.key !== this.pendingButtonKey ||
            (entry?.tab ?? null) !== this.pendingButtonTab || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) { return }
        if (entry) { this.choose(entry) } else { this.cancel() }
    }

    @HostListener('keydown.escape', ['$event']) onEscapeDown (event: KeyboardEvent): void {
        if (event.defaultPrevented || event.isComposing) { return }
        event.preventDefault()
        event.stopPropagation()
    }

    @HostListener('keyup.escape', ['$event']) onEscapeUp (event: KeyboardEvent): void {
        if (event.defaultPrevented || event.isComposing) { return }
        event.preventDefault()
        event.stopPropagation()
        this.pendingEnter = null
        this.pendingButton = null
        if (this.query) {
            this.query = ''
            this.searchInput?.nativeElement.focus()
        } else {
            this.modal.dismiss()
        }
    }

    cancel (): void {
        this.modal.dismiss()
    }
}
