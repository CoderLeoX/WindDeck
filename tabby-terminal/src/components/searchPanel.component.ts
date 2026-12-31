import { Component, Input, Output, EventEmitter, NgZone, OnChanges, OnDestroy, SimpleChanges, HostListener } from '@angular/core'
import { Subject, Subscription, debounceTime } from 'rxjs'
import { Frontend, SearchOptions, SearchState } from '../frontends/frontend'
import { wholeWordMarkPattern } from '../frontends/literalMarkPattern'
import { ConfigService, NotificationsService, TranslateService } from 'tabby-core'

@Component({
    selector: 'search-panel',
    templateUrl: './searchPanel.component.pug',
    styleUrls: ['./searchPanel.component.scss'],
})
export class SearchPanelComponent implements OnChanges, OnDestroy {
    query = ''
    multiMark = false
    invalidMark = false
    pinned = false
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
    private holdTimer: ReturnType<typeof setTimeout> | null = null
    private repeatTimer: ReturnType<typeof setInterval> | null = null
    private pendingButton: { target: HTMLButtonElement, key: string }|null = null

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
        this.pinned = !!this.frontend?.hasPinnedMarks?.()
        this.resultsSubscription = this.frontend?.searchResults$?.subscribe(state => {
            if (!this.pendingQuery && !this.destroyed && this.query && !this.invalidMark) {
                this.ngZone.run(() => { this.state = state })
            }
        })
        if (!changes.frontend.firstChange) {
            this.query = ''
            this.normalQuery = ''
            this.state = { resultCount: 0 }
            this.stopRepeat()
            this.onQueryChange()
        }
    }

    toggleMultiMark (): void {
        if (this.multiMark) {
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
        if (!this.multiMark) { return this.query }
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
        this.pinned = this.frontend.hasPinnedMarks()
    }

    onQueryChange (): void {
        const term = this.searchTerm()
        this.pendingQuery = true
        this.invalidMark = term === null
        this.state = { resultCount: 0 }
        if (!term) { this.frontend.cancelSearch(false) }
        this.queryChanged.next(this.query)
    }

    @HostListener('keydown', ['$event']) onButtonKeyDown (event: KeyboardEvent): void {
        // Search controls are local UI, not terminal/multifocus input.
        const target = event.target
        if (!(target instanceof HTMLButtonElement)) { return }
        event.stopPropagation()
        if (!['Enter', ' '].includes(event.key)) { return }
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
        this.queryChanged.complete()
        this.stopRepeat()
    }
}
