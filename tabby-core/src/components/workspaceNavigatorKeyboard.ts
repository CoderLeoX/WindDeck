/** Local modal keyboard ownership. Only trusted physical key identities,
 * never component or session references, survive a forced close until release. */
const closingKeys = new Set(['Escape', 'Enter', ' '])
const keyIdentity = (event: KeyboardEvent) => event.code && event.code !== 'Unidentified' ? event.code : event.key
const orphanedKeys = new Set<string>()
function orphanGuard (event: KeyboardEvent): void {
    const id = keyIdentity(event)
    if (!orphanedKeys.has(id)) { return }
    if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
        orphanedKeys.delete(id)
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
    private pending: { target: HTMLElement, id: string, key: string }|null = null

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
        const id = keyIdentity(event)
        if (!terminal && !this.held.has(id)) { return }
        if (event.isTrusted) {
            if (event.type === 'keydown') { this.held.add(id) } else { this.held.delete(id) }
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
        const target = event.target
        const action = closingKeys.has(event.key) &&
            (event.key === 'Escape' || target instanceof HTMLButtonElement)
        if (!event.isTrusted) {
            this.pending = null
            if (action) { event.preventDefault() }
            return
        }
        // Editing keys can repeat after a different close key or a mouse
        // click. Retain each physical key independently without preventing
        // normal text, native select, or Tab navigation within the control.
        const id = keyIdentity(event)
        this.held.add(id)
        const prevented = event.defaultPrevented
        if (action) { event.preventDefault() }
        if (event.repeat) { return }
        this.pending = action && !prevented && !event.isComposing && this.held.size === 1 &&
            !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
            target instanceof HTMLElement && target === document.activeElement ? { target, id, key: event.key } : null
    }

    up (event: KeyboardEvent): HTMLElement|null {
        event.stopPropagation()
        if (!event.isTrusted) {
            this.pending = null
            if (closingKeys.has(event.key)) { event.preventDefault() }
            return null
        }
        const id = keyIdentity(event)
        if (!this.held.delete(id)) { return null }
        const pending = this.pending
        this.pending = null
        if (!pending || pending.id !== id || pending.key !== event.key || event.defaultPrevented || event.isComposing) { return null }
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
