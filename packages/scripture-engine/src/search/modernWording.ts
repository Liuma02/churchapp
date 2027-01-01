import { tokenise } from './ftsQuery';

// Phrases people remember from modern translations whose KJV wording differs, so a text search of
// the KJV cannot find them. Offered as a labelled suggestion, never mixed into the results.
const PHRASES: ReadonlyArray<[string, string]> = [
  ['love is patient', '1 Corinthians 13:4'],
  ['love is kind', '1 Corinthians 13:4'],
  ['love never fails', '1 Corinthians 13:8'],
  ['the greatest of these is love', '1 Corinthians 13:13'],
  ['do not be anxious', 'Philippians 4:6'],
  ['do not worry about', 'Matthew 6:25'],
  ['be strong and courageous', 'Joshua 1:9'],
  ['plans to prosper you', 'Jeremiah 29:11'],
  ['i am the way and the truth', 'John 14:6'],
  ['the lord is close to the brokenhearted', 'Psalm 34:18'],
  ['go and make disciples', 'Matthew 28:19'],
  ['new creation', '2 Corinthians 5:17'],
];

export function modernWordingReference(input: string): string | null {
  const query = tokenise(input).join(' ');
  if (query.length < 8) return null;
  return PHRASES.find(([phrase]) => query.includes(phrase) || phrase.startsWith(query))?.[1] ?? null;
}
