/** Local modal keyboard ownership. Only closing-key names, never component
 * or session references, survive a forced close until their trusted release. */
const closingKeys = new Set(['Escape', 'Enter', ' '])
const orphanedKeys = new Set<string>()
function orphanGuard (event: KeyboardEvent): void {
    if (!orphanedKeys.has(event.key)) { return }
    if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
        orphanedKeys.delete(event.key)
        if (!orphanedKeys.size) {
            document.removeEventListener('keydown', orphanGuard, true)
            document.removeEventListener('keyup', orphanGuard, true)
        }
        if (event.type === 'keydown') { return }
    }
    event.preventDefault()
    event.stopImmediatePropagation()
}

export class WorkspaceNavigatorKeyboard {
    private readonly held = new Set<string>()
    private pending: { target: HTMLElement, key: string }|null = null

    constructor (private host: HTMLElement, private modal: boolean) { }

    get idle (): boolean { return this.held.size === 0 }
    owns (host: HTMLElement): boolean { return this.host === host }

    private readonly outside = (event: KeyboardEvent): void => {
        if (event.target instanceof Node && this.host.contains(event.target)) { return }
        // A background focus callback can target a live xterm while the
        // native modal is visible. Block that input; don't capture unrelated
        // controls in a different dialog unless releasing our held key.
        const terminal = this.modal && event.target instanceof HTMLElement &&
            event.target.matches('.xterm-helper-textarea')
        if (!terminal && !this.held.has(event.key)) { return }
        if (event.isTrusted && closingKeys.has(event.key)) {
            if (event.type === 'keydown') { this.held.add(event.key) } else { this.held.delete(event.key) }
        }
        this.pending = null
        event.preventDefault()
        event.stopImmediatePropagation()
    }

    attach (): void {
        document.addEventListener('keydown', this.outside, true)
        document.addEventListener('keyup', this.outside, true)
    }

    down (event: KeyboardEvent): void {
        event.stopPropagation()
        if (!closingKeys.has(event.key)) { return }
        if (!event.isTrusted) { this.pending = null; event.preventDefault(); return }
        const target = event.target
        const action = event.key === 'Escape' || target instanceof HTMLButtonElement
        this.held.add(event.key)
        const prevented = event.defaultPrevented
        if (action) { event.preventDefault() }
        if (event.repeat) { return }
        this.pending = action && !prevented && !event.isComposing && this.held.size === 1 &&
            !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
            target instanceof HTMLElement && target === document.activeElement ? { target, key: event.key } : null
    }

    up (event: KeyboardEvent): HTMLElement|null {
        event.stopPropagation()
        if (!closingKeys.has(event.key)) { return null }
        if (!event.isTrusted) { this.pending = null; event.preventDefault(); return null }
        if (!this.held.delete(event.key)) { return null }
        const pending = this.pending
        this.pending = null
        if (!pending || pending.key !== event.key || event.defaultPrevented || event.isComposing) { return null }
        event.preventDefault()
        return this.held.size === 0 && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
            pending.target === event.target && pending.target === document.activeElement &&
            pending.target.isConnected ? pending.target : null
    }

    invalidate (): void { this.pending = null }

    destroy (): void {
        document.removeEventListener('keydown', this.outside, true)
        document.removeEventListener('keyup', this.outside, true)
        if (this.held.size) {
            if (!orphanedKeys.size) {
                document.addEventListener('keydown', orphanGuard, true)
                document.addEventListener('keyup', orphanGuard, true)
            }
            for (const key of this.held) { orphanedKeys.add(key) }
        }
        this.held.clear()
        this.pending = null
    }
}
