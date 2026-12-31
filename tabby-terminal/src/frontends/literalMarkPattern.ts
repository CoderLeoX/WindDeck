// Keep multi-mark and persistent mark boundaries consistent with xterm 6's
// SearchAddon whole-word delimiter set. A regex boundary is needed *inside*
// the match, so the engine can backtrack to a valid shorter literal.
const SEPARATORS = ' ~!@#$%^&*()+`-=[]{}|\\;:"\',./<>?'.replace(/[\\\[\]\-^]/g, '\\$&')

export function wholeWordMarkPattern (pattern: string): string {
    return `(?<![^${SEPARATORS}])(?:${pattern})(?![^${SEPARATORS}])`
}
