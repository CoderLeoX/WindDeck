/** Stable technical identity of this independent RC; display branding can change later. */
export const desktopAppId = 'io.github.coderleox.winddeck'
export const desktopAppName = 'WindDeck'
export const desktopExecutableName = 'WindDeck'
export const desktopUriScheme = 'winddeck'
export const desktopPortableDataName = 'data-winddeck'
export const desktopWindowsShellKey = 'WindDeck'
export const desktopCredentialPrefix = desktopAppId + ':'

export function ownsDesktopShellCommand (value: unknown, executable: string, argumentsText: string): boolean {
    return value === executable + ' ' + argumentsText || value === '"' + executable + '" ' + argumentsText
}
