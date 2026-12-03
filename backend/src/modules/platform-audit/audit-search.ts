// Arabic search normalization (same as normalizeLookupSearch and the companies list), sent as bind parameters.
// Written as \u escapes on purpose: editors can reorder raw Arabic marks and silently break the range (see a3b4bcb).
// Strip diacritics and tatweel; fold alef forms, taa marbuta and alef maqsura.
export const DIACRITICS = '[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]';
export const FOLD_FROM = '\u0623\u0625\u0622\u0629\u0649';
export const FOLD_TO = '\u0627\u0627\u0627\u0647\u064A';
