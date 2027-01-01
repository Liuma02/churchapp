export const MAX_QUERY_LENGTH = 200;
const MAX_TERMS = 24;

/** Words in the query, with punctuation dropped. Apostrophes inside a word are kept. */
export function tokenise(input: string): string[] {
  const words = input.normalize('NFKC').slice(0, MAX_QUERY_LENGTH).match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu);
  return (words ?? []).slice(0, MAX_TERMS).map((w) => w.toLowerCase());
}

const quote = (term: string): string => `"${term.replace(/"/g, '""')}"`;

export type TextMatch = 'phrase' | 'all' | 'any' | 'prefix';

/**
 * Builds an FTS5 MATCH expression. Every term is a quoted string, so FTS operators typed by
 * the operator (AND, NEAR, *, column filters) have no effect. Returns null when nothing is searchable.
 */
export function buildFtsQuery(input: string, match: TextMatch): string | null {
  const terms = tokenise(input);
  if (terms.length === 0) return null;
  const columns = '{text joined}';
  switch (match) {
    case 'phrase': return `${columns} : ${quote(terms.join(' '))}`;
    case 'all': return `${columns} : (${terms.map(quote).join(' AND ')})`;
    case 'any': return `${columns} : (${terms.map(quote).join(' OR ')})`;
    case 'prefix': return `${columns} : (${terms.map((t, i) => (i === terms.length - 1 ? `${quote(t)} *` : quote(t))).join(' AND ')})`;
  }
}

/** Removes one pair of surrounding quotation marks; reports whether they were there. */
export function unquote(input: string): { text: string; quoted: boolean } {
  const m = /^\s*["“”](.+?)["“”]?\s*$/s.exec(input);
  return m ? { text: m[1]!.trim(), quoted: true } : { text: input.trim(), quoted: false };
}

export const MARK_START = '\u0002';
export const MARK_END = '\u0003';

const WORD = String.raw`[\p{L}\p{N}]`;

/** A pattern for one query word: hyphens inside it are optional and either apostrophe matches. */
function wordPattern(term: string): string {
  return [...term].map((ch) => (/['’]/.test(ch) ? "['’]" : ch)).join('-?');
}

/** Wraps the parts of a verse that satisfied the query in MARK_START / MARK_END. */
export function markMatches(text: string, query: string, match: TextMatch): string {
  const terms = tokenise(query);
  if (terms.length === 0) return text;
  const words = terms.map(wordPattern);
  if (match === 'prefix') words[words.length - 1] += `${WORD}*`;
  const body = match === 'phrase' ? words.join(`(?:(?!${WORD})[^])+`) : words.join('|');
  return text.replace(new RegExp(`(?<!${WORD})(?:${body})(?!${WORD})`, 'giu'), (m) => MARK_START + m + MARK_END);
}
