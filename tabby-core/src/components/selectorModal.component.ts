import { firstBy } from 'thenby'
import { Component, Input, HostListener, ViewChildren, QueryList, ElementRef } from '@angular/core' // eslint-disable-line @typescript-eslint/no-unused-vars
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap'
import FuzzySearch from 'fuzzy-search'
import { SelectorOption } from '../api/selector'

/** @hidden */
@Component({
    selector: 'selector-modal',
    templateUrl: './selectorModal.component.pug',
    styleUrls: ['./selectorModal.component.scss'],
})
export class SelectorModalComponent<T> {
    @Input() options: SelectorOption<T>[]
    @Input() filteredOptions: SelectorOption<T>[]
    @Input() filter = ''
    @Input() name: string
    @Input() selectedIndex = 0
    // Opt-in terminal picker only: dismiss/select after the closing key is
    // released, while the modal still owns focus. Other selectors are unchanged.
    terminalSafeKeyboard = false
    private heldClosingKeys = new Set<string>()
    private releaseUncertain = false
    private pendingClosingKey: { key: string, target: HTMLElement, option?: SelectorOption<T> }|null = null
    hasGroups = false
    @ViewChildren('item') itemChildren: QueryList<ElementRef>
    private preventEdit: boolean

    constructor (public modalInstance: NgbActiveModal) {
        this.preventEdit = false
    }

    ngOnInit (): void {
        this.onFilterChange()
        this.hasGroups = this.options.some(x => x.group)
    }

    @HostListener('keydown', ['$event']) onKeyDown (event: KeyboardEvent): void {
        if (this.terminalSafeKeyboard) {
            event.stopPropagation()
            const target = event.target
            const cancelButton = target instanceof HTMLElement && target.matches('.terminal-picker-cancel')
            const closing = event.key === 'Escape' || event.key === 'Enter' || event.key === ' ' && cancelButton
            if (closing) {
                const previouslyPrevented = event.defaultPrevented
                event.preventDefault()
                // The OS can consume keyup while the window is blurred.
                // A new non-repeat keydown proves a fresh closing stroke.
                if (!event.repeat && this.releaseUncertain) {
                    this.heldClosingKeys.clear()
                    this.releaseUncertain = false
                }
                this.heldClosingKeys.add(event.key)
                if (event.repeat) { return }
                const option = event.key === 'Enter' && !cancelButton ? this.filteredOptions[this.selectedIndex] : undefined
                this.pendingClosingKey = !previouslyPrevented && !event.isComposing && !event.ctrlKey && !event.altKey &&
                    !event.metaKey && !event.shiftKey && this.heldClosingKeys.size === 1 && target instanceof HTMLElement &&
                    target === document.activeElement && (event.key === 'Escape' || cancelButton || option)
                    ? { key: event.key, target, option } : null
                return
            }
        }
        if (event.key === 'Escape') {
            this.close()
        } else if (this.filteredOptions.length > 0) {
            if (event.key === 'PageUp' || event.key === 'ArrowUp' && event.metaKey) {
                this.selectedIndex -= Math.min(10, Math.max(1, this.selectedIndex))
                event.preventDefault()
            } else if (event.key === 'PageDown' || event.key === 'ArrowDown' && event.metaKey) {
                this.selectedIndex += Math.min(10, Math.max(1, this.filteredOptions.length - this.selectedIndex - 1))
                event.preventDefault()
            } else if (event.key === 'ArrowUp') {
                this.selectedIndex--
                event.preventDefault()
            } else if (event.key === 'ArrowDown') {
                this.selectedIndex++
                event.preventDefault()
            } else if (event.key === 'Enter') {
                this.selectOption(this.filteredOptions[this.selectedIndex])
            } else if (event.key === 'Backspace' && !this.preventEdit) {
                if (this.canEditSelected()) {
                    event.preventDefault()
                    this.filter = this.filteredOptions[this.selectedIndex].freeInputEquivalent!
                    this.onFilterChange()
                } else {
                    this.preventEdit = true
                }
            }

            this.selectedIndex = (this.selectedIndex + this.filteredOptions.length) % this.filteredOptions.length

            Array.from(this.itemChildren)[this.selectedIndex]?.nativeElement.scrollIntoView({
                behavior: 'smooth',
                block: 'nearest',
            })
        }
    }

    @HostListener('keyup', ['$event']) onKeyUp (event: KeyboardEvent): void {
        if (this.terminalSafeKeyboard) {
            event.stopPropagation()
            if (this.heldClosingKeys.delete(event.key)) {
                if (!this.heldClosingKeys.size) { this.releaseUncertain = false }
                const pending = this.pendingClosingKey
                this.pendingClosingKey = null
                const previouslyPrevented = event.defaultPrevented
                event.preventDefault()
                if (!pending || pending.key !== event.key || previouslyPrevented || this.heldClosingKeys.size ||
                    event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
                    pending.target !== document.activeElement || pending.target !== event.target || !pending.target.isConnected) { return }
                if (pending.option) {
                    if (this.filteredOptions[this.selectedIndex] === pending.option) { this.selectOption(pending.option) }
                } else {
                    this.close()
                }
                return
            }
        }
        if (event.key === 'Backspace' && this.preventEdit) {
            this.preventEdit = false
        }
    }

    @HostListener('document:keyup', ['$event']) onOutsideKeyUp (event: KeyboardEvent): void {
        // Host keyup is stopped above. A click can transfer focus to Ngb's
        // enclosing window before keyup, so retire the held key there too.
        // An outside release may NEVER select or dismiss anything.
        if (this.terminalSafeKeyboard && this.heldClosingKeys.delete(event.key)) {
            if (!this.heldClosingKeys.size) { this.releaseUncertain = false }
            this.pendingClosingKey = null
            event.preventDefault()
            event.stopPropagation()
        }
    }

    @HostListener('focusout') onFocusOut (): void {
        // A changed focus invalidates the action, but the modal remains open
        // while the closing key is held, including during mouse clicks.
        this.pendingClosingKey = null
    }

    @HostListener('window:blur') onWindowBlur (): void {
        this.pendingClosingKey = null
        // Don't close on a mouse click while a key might still be held.
        // A witnessed release, or a fresh closing stroke on return, retires it.
        this.releaseUncertain = this.heldClosingKeys.size > 0
    }

    onFilterChange (): void {
        const f = this.filter.trim().toLowerCase()
        if (!f) {
            this.filteredOptions = this.options.slice().sort(
                firstBy<SelectorOption<T>, number>(x => x.weight ?? 0)
                    .thenBy<string>(x => x.group ?? '')
                    .thenBy<string>(x => x.name),
            )
                .filter(x => !x.freeInputPattern)
        } else {
            // eslint-disable-next-line @typescript-eslint/restrict-plus-operands
            this.filteredOptions = new FuzzySearch(
                this.options,
                ['name', 'group', 'description'],
                { sort: true },
            ).search(f)

            this.options.filter(x => x.freeInputPattern).sort(firstBy<SelectorOption<T>, number>(x => x.weight ?? 0)).forEach(freeOption => {
                if (!this.filteredOptions.includes(freeOption)) {
                    this.filteredOptions.push(freeOption)
                }
            })
        }
        this.selectedIndex = Math.max(0, this.selectedIndex)
        this.selectedIndex = Math.min(this.filteredOptions.length - 1, this.selectedIndex)
    }

    filterMatches (option: SelectorOption<T>, terms: string[]): boolean {
        const content = (option.group ?? '') + option.name + (option.description ?? '')
        return terms.every(term => content.toLowerCase().includes(term))
    }

    getOptionText (option: SelectorOption<T>): string {
        if (option.freeInputPattern) {
            return option.freeInputPattern.replace('%s', this.filter)
        }
        return option.name
    }

    selectOption (option: SelectorOption<T>): void {
        if (this.terminalSafeKeyboard && this.heldClosingKeys.size) { this.pendingClosingKey = null; return }
        this.modalInstance.close(option.result)
        setTimeout(() => option.callback?.(this.filter))
    }

    canEditSelected (): boolean {
        return !this.filter && !!this.filteredOptions[this.selectedIndex].freeInputEquivalent && this.options.some(x => x.freeInputPattern)
    }

    close (): void {
        if (this.terminalSafeKeyboard && this.heldClosingKeys.size) { this.pendingClosingKey = null; return }
        this.modalInstance.dismiss()
    }
}
