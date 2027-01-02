import { Component, Input, Output, EventEmitter, NgZone, OnChanges, OnDestroy, SimpleChanges, HostListener, ViewChild, ElementRef } from '@angular/core'
import { Subject, Subscription, debounceTime } from 'rxjs'
import { Frontend, SearchOptions, SearchState } from '../frontends/frontend'
import { PINNED_MARK_PALETTE, wholeWordMarkPattern } from '../frontends/literalMarkPattern'
import { ConfigService, NotificationsService, TranslateService } from 'tabby-core'
import type { PinnedMarkPattern, PinnedMarkSnapshot } from '../frontends/pinnedMarks'

@Component({
    selector: 'search-panel',
    templateUrl: './searchPanel.component.pug',
    styleUrls: ['./searchPanel.component.scss'],
})
export class SearchPanelComponent implements OnChanges, OnDestroy {
    query = ''
    multiMark = false
    invalidMark = false
    invalidRegex = false
    // @xterm/addon-search's default highlight/result tracker cap. Navigation
    // may still find a matching selection outside this tracked set.
    readonly highlightLimit = 1000
    pinned = false
    pinnedState: PinnedMarkSnapshot|null = null
    showPinnedPatterns = false
    readonly markPalette = PINNED_MARK_PALETTE
    @ViewChild('queryInput', { static: true }) private queryInput?: ElementRef<HTMLInputElement>
    get inputElement (): HTMLInputElement|undefined { return this.queryInput?.nativeElement }
    @Input() frontend: Frontend
    state: SearchState = { resultCount: 0 }
    options: SearchOptions = {
        incremental: true,
        ...this.config.store.terminal.searchOptions,
    }

    @Output() close = new EventEmitter()

    private queryChanged = new Subject<string>()
    private destroyed = false
    private pendingQuery = false
    private normalQuery = ''
    private resultsSubscription?: Subscription
    private pinnedSubscription?: Subscription
    private holdTimer: ReturnType<typeof setTimeout> | null = null
    private repeatTimer: ReturnType<typeof setInterval> | null = null
    private pendingButton: { target: HTMLButtonElement, key: string }|null = null
    private pinnedFindOptions?: { caseSensitive?: boolean, wholeWord?: boolean, findCase: boolean, findWhole: boolean }
    // Only keys born on the new Find action need custody outside this view.
    // Keep key identifiers, never a DOM/view or frontend reference.
    private static findHeldKeys = new Set<string>()
    private static findPhysicalKey (event: KeyboardEvent): string {
        return event.code && event.code !== 'Unidentified' ? event.code : event.key
    }
    private static guardFindKeys = (event: KeyboardEvent): void => {
        const key = SearchPanelComponent.findPhysicalKey(event)
        const held = SearchPanelComponent.findHeldKeys
        if (!held.has(key)) { return }
        const local = event.target instanceof HTMLButtonElement && event.target.classList.contains('pinned-mark-find')
        if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
            held.delete(key)
            if (!held.size) {
                document.removeEventListener('keydown', SearchPanelComponent.guardFindKeys, true)
                document.removeEventListener('keyup', SearchPanelComponent.guardFindKeys, true)
            }
            if (event.type === 'keydown' || local) { return }
        }
        if (!local) { event.preventDefault(); event.stopImmediatePropagation() }
    }


    private readonly HOLD_DELAY = 400
    private readonly REPEAT_INTERVAL = 100

    icons = {
        'case': require('../icons/case.svg'),
        regexp: require('../icons/regexp.svg'),
        wholeWord: require('../icons/whole-word.svg'),
        arrowUp: require('../icons/arrow-up.svg'),
        arrowDown: require('../icons/arrow-down.svg'),
        close: require('../icons/close.svg'),
    }

    constructor (
        private notifications: NotificationsService,
        private translate: TranslateService,
        public config: ConfigService,
        private ngZone: NgZone,
    ) {
        this.queryChanged.pipe(debounceTime(250)).subscribe(() => {
            if (!this.destroyed) { this.findPrevious(true) }
        })
    }

    setQueryFromSelection (query: string): void {
        this.query = query
        this.onQueryChange()
    }

    ngOnChanges (changes: SimpleChanges): void {
        if (!changes.frontend) { return }
        this.resultsSubscription?.unsubscribe()
        this.pinnedSubscription?.unsubscribe()
        this.hidePinnedManager()
        this.syncPinnedState()
        this.pinnedSubscription = this.frontend?.pinnedMarkResults$?.subscribe(state => {
            if (!this.destroyed) { this.ngZone.run(() => this.applyPinnedState(state)) }
        })
        this.resultsSubscription = this.frontend?.searchResults$?.subscribe(state => {
            if (!this.pendingQuery && !this.destroyed && this.query && !this.invalidMark && !this.invalidRegex) {
                this.ngZone.run(() => { this.state = state })
            }
        })
        if (!changes.frontend.firstChange) {
            this.restorePinnedFindOptions()
            this.multiMark = false
            this.query = ''
            this.normalQuery = ''
            this.state = { resultCount: 0 }
            this.stopRepeat()
            this.onQueryChange()
        }
    }

    toggleMultiMark (): void {
        if (this.multiMark) {
            this.restorePinnedFindOptions()
            this.query = this.normalQuery
        } else {
            this.normalQuery = this.query
            this.query = this.query.replace(/[\\|]/g, '\\$&')
        }
        this.multiMark = !this.multiMark
        this.frontend.cancelSearch(false)
        this.onQueryChange()
    }

    // Multi-mark uses bounded literal alternatives, never user-supplied regex.
    // A pipe separates terms; backslash escapes a literal pipe or backslash.
    private markTerms (): string[] | null {
        if (this.query.length > 1024) { return null }
        const terms: string[] = []
        let part = ''
        for (let i = 0; i < this.query.length; i++) {
            const c = this.query[i]
            if (c === '\\' && ['|', '\\'].includes(this.query[i + 1])) {
                part += this.query[++i]
            } else if (c === '|') {
                terms.push(part.trim())
                part = ''
            } else {
                part += c
            }
        }
        terms.push(part.trim())
        const unique = [...new Set(terms.filter(Boolean))]
        if (unique.length > 16 || unique.some(x => x.length > 128)) {
            return null
        }
        return unique
    }

    private searchTerm (): string | null {
        if (!this.multiMark) {
            if (this.options.regex && this.query) {
                // SearchAddon constructs a JS RegExp when scanning; malformed
                // user input must not escape the debounce or navigation path.
                try { new RegExp(this.query, this.options.caseSensitive ? 'g' : 'gi') } catch { return null }
            }
            return this.query
        }
        const terms = this.markTerms()
        if (terms === null) { return null }
        const pattern = terms.sort((a, b) => b.length - a.length)
            .map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
        return pattern && this.options.wholeWord ? wholeWordMarkPattern(pattern) : pattern
    }

    togglePinnedMarks (): void {
        if (this.pinned) {
            this.frontend.setPinnedMarks(null)
        } else {
            const terms = this.markTerms()
            if (!this.multiMark || !terms?.length) { return }
            this.frontend.setPinnedMarks({terms, caseSensitive: !!this.options.caseSensitive, wholeWord: !!this.options.wholeWord})
        }
        this.syncPinnedState()
    }

    private syncPinnedState (): void {
        this.applyPinnedState(this.frontend?.getPinnedMarkSnapshot?.() ?? null)
    }

    private applyPinnedState (state: PinnedMarkSnapshot|null): void {
        this.pinnedState = state
        this.pinned = !!state || !!this.frontend?.hasPinnedMarks?.()
        if (!this.pinned) { this.hidePinnedManager() }
    }

    private hidePinnedManager (): void {
        const input = this.queryInput?.nativeElement
        // A replaced frontend or externally cleared pins can remove focused drawer
        // controls. Keep that local focus in the search input, never the terminal.
        if (input && this.showPinnedPatterns && document.activeElement?.closest('.pinned-mark-list')?.closest('search-panel') === input.closest('search-panel')) {
            input.focus()
        }
        this.pendingButton = null
        this.showPinnedPatterns = false
    }

    togglePinnedManager (): void {
        if (!this.pinnedState) { return }
        if (this.showPinnedPatterns) { this.hidePinnedManager() }
        else { this.showPinnedPatterns = true }
    }

    onPinnedManagerMouseDown (event: MouseEvent, input: HTMLInputElement): void {
        event.stopPropagation()
        // Static drawer chrome must not steal focus to the document/terminal.
        if (!(event.target instanceof Element) || !event.target.closest('button,input,select')) {
            event.preventDefault()
            input.focus()
        }
    }

    onPinnedManagerEscape (event: KeyboardEvent, input: HTMLInputElement): void {
        event.stopPropagation()
        if (event.isComposing) { return }
        event.preventDefault()
        if (event.type === 'keyup') {
            this.hidePinnedManager()
            input.focus()
        }
    }

    trackPinnedPattern (_index: number, pattern: PinnedMarkPattern): string { return pattern.text }

    private savePinnedPatterns (patterns: PinnedMarkPattern[]): void {
        const state = this.pinnedState
        if (!state) { return }
        this.frontend.setPinnedMarks(patterns.length ? {
            patterns: patterns.map(({text, color, enabled}) => ({text, color, enabled})),
            caseSensitive: state.caseSensitive, wholeWord: state.wholeWord,
        } : null)
        this.syncPinnedState()
    }

    togglePinnedPattern (text: string): void {
        if (!this.pinnedState?.patterns.some(p => p.text === text)) { return }
        this.savePinnedPatterns(this.pinnedState.patterns.map(p => p.text === text ? {...p, enabled: !p.enabled} : p))
    }

    recolorPinnedPattern (text: string, color: string): void {
        if (!this.pinnedState?.patterns.some(p => p.text === text) || !this.markPalette.some(p => p.color === color)) { return }
        this.savePinnedPatterns(this.pinnedState.patterns.map(p => p.text === text ? {...p, color} : p))
    }

    findPinnedPattern (pattern: PinnedMarkSnapshot['patterns'][number]): void {
        // Use only the currently rendered, enabled pin in this pane. A
        // replaced drawer row or externally disabled pin must not act.
        const state = this.pinnedState
        const current = this.frontend?.getPinnedMarkSnapshot?.()
        if (this.destroyed || !this.showPinnedPatterns || !pattern.enabled || !state?.patterns.includes(pattern) ||
            !current?.patterns.some(p => p.text === pattern.text && p.enabled) || pattern.text.trim() !== pattern.text) { return }
        this.stopRepeat()
        if (!this.multiMark) { this.normalQuery = this.query }
        this.multiMark = true
        this.query = pattern.text.replace(/[\\|]/g, '\\$&')
        // These options are local until the user explicitly changes/saves
        // ordinary search options. Never change the stored pins or colors.
        this.pinnedFindOptions = {
            caseSensitive: this.pinnedFindOptions ? this.pinnedFindOptions.caseSensitive : this.options.caseSensitive,
            wholeWord: this.pinnedFindOptions ? this.pinnedFindOptions.wholeWord : this.options.wholeWord,
            findCase: current.caseSensitive, findWhole: current.wholeWord,
        }
        this.options = { ...this.options, caseSensitive: current.caseSensitive, wholeWord: current.wholeWord }
        this.frontend.cancelSearch(false)
        this.onQueryChange()
        this.queryInput?.nativeElement.focus()
    }

    private restorePinnedFindOptions (preserveExplicitChange = false): void {
        const previous = this.pinnedFindOptions
        if (!previous) { return }
        // Save is triggered by a visible option toggle. Keep that changed
        // value, but never persist another untouched, pin-derived option.
        if (!preserveExplicitChange || this.options.caseSensitive === previous.findCase) { this.options.caseSensitive = previous.caseSensitive }
        if (!preserveExplicitChange || this.options.wholeWord === previous.findWhole) { this.options.wholeWord = previous.wholeWord }
        this.pinnedFindOptions = undefined
    }

    removePinnedPattern (text: string): void {
        if (this.pinnedState?.patterns.some(p => p.text === text)) {
            this.savePinnedPatterns(this.pinnedState.patterns.filter(p => p.text !== text))
        }
    }

    clearPinnedPatterns (): void { this.savePinnedPatterns([]) }

    private newPinnedTerms (): string[] {
        const state = this.pinnedState
        if (!this.multiMark || !state) { return [] }
        const existing = state.patterns.map(p => p.text)
        const extra = (this.markTerms() ?? []).filter(term => !existing.includes(term))
        const all = [...existing, ...extra]
        return all.length <= 16 && all.join('|').length <= 1024 ? extra : []
    }

    get canAddPinnedTerms (): boolean { return !!this.newPinnedTerms().length }

    addPinnedTerms (): void {
        if (!this.pinnedState) { return }
        const extra = this.newPinnedTerms()
        if (!extra.length) { return }
        const patterns: PinnedMarkPattern[] = [...this.pinnedState.patterns]
        for (const text of extra) {
            const color = this.markPalette.find(c => !patterns.some(p => p.color === c.color))?.color ?? this.markPalette[patterns.length % this.markPalette.length].color
            patterns.push({text, color, enabled: true})
        }
        this.savePinnedPatterns(patterns)
    }

    get searchCounter (): string {
        if (this.invalidRegex) { return 'Invalid regex' }
        if (this.invalidMark) { return 'Mark limit' }
        const index = this.state.resultIndex
        return `${index !== undefined && index >= 0 ? index + 1 : '–'} / ${this.state.resultCount}${this.state.resultCount >= this.highlightLimit ? '+' : ''}`
    }

    get searchCounterTitle (): string {
        if (this.invalidRegex) { return 'Invalid regular expression' }
        if (this.invalidMark) { return 'Mark limit: 16 terms, 128 characters each, 1024 total' }
        if (this.state.resultCount >= this.highlightLimit) {
            return 'At least 1000 matches; at most 1000 are tracked and highlighted. Navigation can select a match beyond the tracked set (–).'
        }
        return 'Tracked search matches'
    }

    onQueryChange (): void {
        const term = this.searchTerm()
        const hadResult = this.state.resultCount > 0
        this.pendingQuery = true
        this.invalidMark = this.multiMark && term === null
        this.invalidRegex = !this.multiMark && term === null
        this.state = { resultCount: 0 }
        if (!term) {
            this.frontend.cancelSearch(false)
            // Invalid regex is not a search result; avoid leaving the previous
            // highlighted search selection looking like a current match.
            if (this.invalidRegex && hadResult) { this.frontend.clearSelection() }
        }
        this.queryChanged.next(this.query)
    }

    @HostListener('keydown', ['$event']) onButtonKeyDown (event: KeyboardEvent): void {
        // Search controls are local UI, not terminal/multifocus input.
        const target = event.target
        if (!(target instanceof HTMLButtonElement)) { return }
        event.stopPropagation()
        if (!['Enter', ' '].includes(event.key)) { return }
        if (target.classList.contains('pinned-mark-find')) {
            if (!event.isTrusted) { event.preventDefault(); this.pendingButton = null; return }
            const held = SearchPanelComponent.findHeldKeys
            if (!held.size) {
                document.addEventListener('keydown', SearchPanelComponent.guardFindKeys, true)
                document.addEventListener('keyup', SearchPanelComponent.guardFindKeys, true)
            }
            held.add(SearchPanelComponent.findPhysicalKey(event))
        }
        if (event.defaultPrevented || event.isComposing) {
            this.pendingButton = null
            return
        }
        // In particular, Close must not activate on keydown and expose the
        // terminal to a held/repeated Enter after the search panel disappears.
        event.preventDefault()
        if (event.repeat) { return }
        this.pendingButton = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            target !== document.activeElement || target.disabled ? null : { target, key: event.key }
    }

    @HostListener('keyup', ['$event']) onButtonKeyUp (event: KeyboardEvent): void {
        const target = event.target
        if (!(target instanceof HTMLButtonElement)) { return }
        event.stopPropagation()
        if (!['Enter', ' '].includes(event.key)) { return }
        const pending = this.pendingButton
        this.pendingButton = null
        if (target.classList.contains('pinned-mark-find') && !event.isTrusted) { event.preventDefault(); return }
        if (event.defaultPrevented || event.isComposing) { return }
        event.preventDefault()
        if (pending?.target === target && pending.key === event.key && target === document.activeElement &&
            target.isConnected && !target.disabled && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
            target.click()
        }
    }

    @HostListener('focusout') onPanelFocusOut (): void {
        this.pendingButton = null
    }

    @HostListener('window:blur') onPanelWindowBlur (): void { this.pendingButton = null }

    onSearchEscape (event: KeyboardEvent): void {
        event.stopPropagation()
        if (event.isComposing) { return }
        event.preventDefault()
        if (event.type === 'keyup') { this.close.emit() }
    }

    onKeyDown (event: KeyboardEvent): void {
        if (event.key !== 'Enter' || event.repeat) { return }
        if (this.holdTimer ?? this.repeatTimer) { return }

        this.holdTimer = setTimeout(() => {
            this.holdTimer = null
            this.ngZone.runOutsideAngular(() => {
                this.repeatTimer = setInterval(() => {
                    this.ngZone.run(() => {
                        this.findPrevious()
                        if (!this.state.resultCount) {
                            // nothing to cycle through - one notice is enough
                            this.stopRepeat()
                        }
                    })
                }, this.REPEAT_INTERVAL)
            })
        }, this.HOLD_DELAY)
    }

    private stopRepeat (fireOnTap = false): void {
        if (this.holdTimer) {
            clearTimeout(this.holdTimer)
            this.holdTimer = null
            if (fireOnTap) { this.findPrevious() }
        }
        if (this.repeatTimer) { clearInterval(this.repeatTimer); this.repeatTimer = null }
    }

    onKeyUp (event: KeyboardEvent): void {
        if (event.key !== 'Enter') { return }
        this.stopRepeat(true)
    }

    onBlur (): void {
        this.stopRepeat(false)
    }

    findNext (incremental = false): void {
        const term = this.searchTerm()
        if (!term) { return }
        this.state = this.frontend.findNext(term, { ...this.options, regex: this.multiMark || this.options.regex, incremental: incremental || undefined })
        this.pendingQuery = false
        if (!this.state.resultCount) {
            this.notifications.notice(this.translate.instant('Not found'))
        }
    }

    findPrevious (incremental = false): void {
        const term = this.searchTerm()
        if (!term) { return }
        this.state = this.frontend.findPrevious(term, { ...this.options, regex: this.multiMark || this.options.regex, incremental: incremental || undefined })
        this.pendingQuery = false
        if (!this.state.resultCount) {
            this.notifications.notice(this.translate.instant('Not found'))
        }
    }

    saveSearchOptions (): void {
        this.restorePinnedFindOptions(true)
        this.config.store.terminal.searchOptions.regex = this.options.regex
        this.config.store.terminal.searchOptions.caseSensitive = this.options.caseSensitive
        this.config.store.terminal.searchOptions.wholeWord = this.options.wholeWord

        this.config.save()
        this.onQueryChange()
    }

    ngOnDestroy (): void {
        this.destroyed = true
        this.pendingButton = null
        this.resultsSubscription?.unsubscribe()
        this.pinnedSubscription?.unsubscribe()
        this.queryChanged.complete()
        this.stopRepeat()
    }
}
