// Keep multi-mark and persistent mark boundaries consistent with xterm 6's
// SearchAddon whole-word delimiter set. A regex boundary is needed *inside*
// the match, so the engine can backtrack to a valid shorter literal.
const SEPARATORS = ' ~!@#$%^&*()+`-=[]{}|\\;:"\',./<>?'.replace(/[\\\[\]\-^]/g, '\\$&')

export function wholeWordMarkPattern (pattern: string): string {
    return `(?<![^${SEPARATORS}])(?:${pattern})(?![^${SEPARATORS}])`
}

// Fixed dark colors preserve legibility with a white marked-cell foreground.
export const PINNED_MARK_PALETTE = [
    { name: 'Red', color: '#a33131' }, { name: 'Blue', color: '#255c9e' },
    { name: 'Green', color: '#286842' }, { name: 'Purple', color: '#774aa0' },
    { name: 'Amber', color: '#86500b' }, { name: 'Teal', color: '#006f77' },
    { name: 'Rose', color: '#8b3f65' }, { name: 'Slate', color: '#53566e' },
    { name: 'Dark red', color: '#88292a' }, { name: 'Dark blue', color: '#285375' },
    { name: 'Olive', color: '#4a6824' }, { name: 'Violet', color: '#673282' },
    { name: 'Ochre', color: '#795c29' }, { name: 'Dark teal', color: '#20616b' },
    { name: 'Brown', color: '#784735' }, { name: 'Gray', color: '#4f5153' },
] as const
