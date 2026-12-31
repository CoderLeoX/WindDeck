export interface LogTailMatch { start: number, end: number }

/** Non-overlapping literal matching in the current bounded text snapshot.
 * Normalize only the native textarea's CRLF/CR→LF conversion; Unicode
 * RegExp i/u keeps offsets in original UTF-16 code units, unlike lowercasing. */
export function findLogTailMatches (text: string, query: string, matchCase = false): {matches: LogTailMatch[], capped: boolean} {
    const matches: LogTailMatch[] = []
    if (!query || query.length > 128 || /[\r\n]/.test(query) || Array.from(query).some(c => c.length === 1 && /[\ud800-\udfff]/.test(c))) return {matches, capped: false}
    const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(literal, matchCase ? 'gu' : 'giu')
    const snapshot = text.replace(/\r\n?/g, '\n')
    let match: RegExpExecArray|null
    while ((match = pattern.exec(snapshot))) {
        if (matches.length === 4096) return {matches, capped: true}
        matches.push({start: match.index, end: match.index+match[0].length})
    }
    return {matches, capped: false}
}
