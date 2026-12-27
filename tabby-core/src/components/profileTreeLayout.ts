// Leave room for tabs, toolbar actions and the native caption buttons.
export const windowsProfileTreeContentWidth = 640
export const profileTreeMinWidth = 200
export const profileTreeMaxWidth = 600

export function canShowWindowsProfileTree (viewportWidth: number, fullscreen: boolean): boolean {
    return !fullscreen && viewportWidth >= windowsProfileTreeContentWidth + profileTreeMinWidth
}

export function windowsProfileTreeWidth (preferred: number, viewportWidth: number): number {
    const max = Math.max(profileTreeMinWidth, Math.min(profileTreeMaxWidth, viewportWidth - windowsProfileTreeContentWidth))
    return Math.min(Math.max(Number.isFinite(preferred) ? preferred : 300, profileTreeMinWidth), max)
}
