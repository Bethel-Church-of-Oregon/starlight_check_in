/**
 * English names come in two parts (first / last) since registration asks for
 * them separately. `english_name` stays the whole name, "First Last", built
 * here from the two parts, so search and every screen keep reading one column.
 *
 * Students registered before the split have only `english_name`; for them
 * `splitEnglishName` guesses the parts. Plain functions, shared by the API
 * routes and the label renderer.
 */

const NAME_SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i

/** "First Last" from the two parts; null when both are empty. */
export function joinEnglishName(first: string | null, last: string | null): string | null {
  const joined = [first, last]
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .join(' ')
  return joined || null
}

/**
 * "Mary Anne Smith" → ["Mary Anne", "Smith"]: the last word is taken as the
 * surname, keeping a suffix with it ("John Smith Jr." → ["John", "Smith Jr."]).
 * One word is all first name. Only for names entered before first/last were
 * separate fields.
 */
export function splitEnglishName(name: string): [string, string | null] {
  const words = name.trim().split(/\s+/)
  let lastStart = words.length - 1
  if (lastStart > 1 && NAME_SUFFIX.test(words[lastStart])) lastStart--
  if (lastStart < 1) return [words.join(' '), null]
  return [words.slice(0, lastStart).join(' '), words.slice(lastStart).join(' ')]
}

/**
 * The Korean name as the label prints it: at most its first two words.
 * "제이든 양 데이비스" → "제이든 양", so a long transliterated name stays big
 * on the label; "마쥬크 해나" and "김민준" are printed as they are. Screens
 * always show the whole name.
 */
export function labelKoreanName(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).join(' ')
}
