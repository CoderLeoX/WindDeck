export interface LogTailMatch { start: number, end: number }

export function validLogTailQuery (query: string): boolean {
    return !!query && query.length <= 128 && !/[\r\n]/.test(query) &&
        !Array.from(query).some(c => c.length === 1 && /[\ud800-\udfff]/.test(c))
}

function logTailPattern (query: string, matchCase: boolean): RegExp {
    const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(literal, matchCase ? 'gu' : 'giu')
}

/** Existence only: a bounded page scan never allocates a match array. */
export function hasLogTailMatch (text: string, query: string, matchCase = false): boolean {
    return validLogTailQuery(query) && logTailPattern(query, matchCase).test(text.replace(/\r\n?/g, '\n'))
}

/** Non-overlapping literal matching in the current bounded text snapshot.
 * Normalize only the native textarea's CRLF/CR→LF conversion; Unicode
 * RegExp i/u keeps offsets in original UTF-16 code units, unlike lowercasing. */
export function findLogTailMatches (text: string, query: string, matchCase = false): {matches: LogTailMatch[], capped: boolean} {
    const matches: LogTailMatch[] = []
    if (!validLogTailQuery(query)) return {matches, capped: false}
    const pattern = logTailPattern(query, matchCase)
    const snapshot = text.replace(/\r\n?/g, '\n')
    let match: RegExpExecArray|null
    while ((match = pattern.exec(snapshot))) {
        if (matches.length === 4096) return {matches, capped: true}
        matches.push({start: match.index, end: match.index+match[0].length})
    }
    return {matches, capped: false}
}
