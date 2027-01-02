/* How names and phone numbers are matched: without accents, case or punctuation, so "Garcia"
   finds "García-Núñez" and "5550142" finds "(813) 555-0142". */

/** Letters that Unicode does not take apart into a plain letter and its mark. */
const PLAIN: Readonly<Record<string, string>> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ħ: "h",
  ı: "i",
  ł: "l",
  þ: "th",
};

/** A name as search reads it: plain lower-case words with one space between them. */
export function nameKey(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[ßæœøđðħıłþ]/gu, (letter) => PLAIN[letter] ?? letter)
    .replaceAll(/[^\p{L}\p{N}\s-]/gu, "")
    .replaceAll(/[\s-]+/gu, " ")
    .trim();
}

export const digitsOf = (text: string): string => text.replaceAll(/\D/gu, "");

/**
 * The digits of a phone number as someone types it into a search. A country code typed as one
 * ("+1", "1 (813)", or eleven digits) is dropped; a bare leading 1 may be part of the number.
 */
export function phoneQuery(query: string): string {
  const digits = digitsOf(query);
  const withCountry =
    /^(?:\+1|1\D)/u.test(query) || (digits.length === 11 && digits.startsWith("1"));
  return withCountry ? digits.slice(1) : digits;
}

/** Whether every word typed starts a word of the name, in any order. Both are name keys. */
export const startsWords = (key: string, words: readonly string[]) =>
  words.every((word) => ` ${key}`.includes(` ${word}`));
