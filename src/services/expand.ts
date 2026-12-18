/**
 * Expands a host pattern into a finite list of names.
 *
 * Deliberately not a regular expression. A regex matches strings rather than
 * generating them - `.` and `+` describe infinite sets - so it cannot be turned
 * into a list in the general case. This is brace expansion, as bash and pdsh do
 * it, which is finite and predictable.
 *
 * Accepted forms, which may be mixed and nested in sequence:
 *
 *   {a,b,c}   (a|b|c)      alternation
 *   {1..3}    [1-3]        inclusive numeric range
 *   {01..12}  [01-12]      zero-padded to the width of the first bound
 *
 * Everything else is literal. A backslash escapes the next character.
 */

export class ExpandError extends Error { }

/** A cap on the result, so a careless pattern cannot lock up the UI. */
export const MAX_EXPANSION = 2000

interface Token {
    /** Literal text, or the alternatives this position can take */
    alternatives: string[]
}

function expandRange(from: string, to: string): string[] {
    const start = parseInt(from, 10)
    const end = parseInt(to, 10)
    if (isNaN(start) || isNaN(end)) {
        throw new ExpandError(`"${from}-${to}" is not a numeric range`)
    }
    if (end < start) {
        throw new ExpandError(`range ${from}-${to} counts backwards`)
    }
    if (end - start + 1 > MAX_EXPANSION) {
        throw new ExpandError(`range ${from}-${to} is too large`)
    }

    // A leading zero on the first bound sets the width: 01-12 gives 01..12
    const width = from.length > 1 && from.startsWith('0') ? from.length : 0
    const out: string[] = []
    for (let i = start; i <= end; i++) {
        out.push(width ? String(i).padStart(width, '0') : String(i))
    }
    return out
}

/** Splits the body of a group into alternatives, honouring ranges. */
function parseGroupBody(body: string, separator: ',' | '|'): string[] {
    // {1..3} form
    const dotted = /^\s*(\d+)\s*\.\.\s*(\d+)\s*$/.exec(body)
    if (dotted) {
        return expandRange(dotted[1], dotted[2])
    }
    const parts = body.split(separator).map(x => x.trim())
    if (parts.some(x => x === '')) {
        throw new ExpandError(`empty alternative in "${body}"`)
    }
    return parts
}

function tokenize(pattern: string): Token[] {
    const tokens: Token[] = []
    let literal = ''

    const flushLiteral = () => {
        if (literal) {
            tokens.push({ alternatives: [literal] })
            literal = ''
        }
    }

    for (let i = 0; i < pattern.length; i++) {
        const ch = pattern[i]

        if (ch === '\\') {
            literal += pattern[i + 1] ?? ''
            i++
            continue
        }

        const closer = ch === '{' ? '}' : ch === '(' ? ')' : ch === '[' ? ']' : null
        if (!closer) {
            literal += ch
            continue
        }

        const end = pattern.indexOf(closer, i + 1)
        if (end === -1) {
            throw new ExpandError(`"${ch}" at position ${i + 1} is never closed`)
        }

        const body = pattern.slice(i + 1, end)
        flushLiteral()

        if (ch === '[') {
            // [1-3] or [01-12]; a bare [abc] is not a character class here
            const dashed = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(body)
            if (!dashed) {
                throw new ExpandError(`"[${body}]" must be a numeric range such as [1-3] or [01-12]`)
            }
            tokens.push({ alternatives: expandRange(dashed[1], dashed[2]) })
        } else {
            tokens.push({ alternatives: parseGroupBody(body, ch === '{' ? ',' : '|') })
        }

        i = end
    }

    flushLiteral()
    return tokens
}

/**
 * Expands the pattern. Results come out in a stable order: the rightmost group
 * varies fastest, so sibling hosts stay adjacent.
 */
export function expandPattern(pattern: string): string[] {
    const trimmed = pattern.trim()
    if (!trimmed) {
        return []
    }

    const tokens = tokenize(trimmed)

    let total = 1
    for (const token of tokens) {
        total *= token.alternatives.length
        if (total > MAX_EXPANSION) {
            throw new ExpandError(`that pattern makes more than ${MAX_EXPANSION} names`)
        }
    }

    let results = ['']
    for (const token of tokens) {
        const next: string[] = []
        for (const prefix of results) {
            for (const alternative of token.alternatives) {
                next.push(prefix + alternative)
            }
        }
        results = next
    }
    return results
}

/** How many names a pattern makes, or an error message. */
export function describeExpansion(pattern: string): { count: number, error?: string } {
    try {
        return { count: expandPattern(pattern).length }
    } catch (error) {
        return { count: 0, error: error instanceof Error ? error.message : String(error) }
    }
}
