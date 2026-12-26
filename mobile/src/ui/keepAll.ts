// CSS word-break: keep-all for React Native text (see T in components.tsx).
// A WORD JOINER (U+2060) after each Hangul letter that is followed by more of the word,
// and between a digit or Latin letter and the Hangul right after it ("1박", "AI를").
// Spaces stay breakable, so sentences still wrap between words.
const WJ = '\u2060';
const KEEP_ALL = /([\uAC00-\uD7A3])(?=[^\s\u2060])|([0-9A-Za-z])(?=[\uAC00-\uD7A3])/g;
export const keepAll = (t: string) => t.replace(KEEP_ALL, (c) => c + WJ);
