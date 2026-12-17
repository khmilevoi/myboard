const GENITIVE_NUMERALS = [
  'одного',
  'двух',
  'трёх',
  'четырёх',
  'пяти',
  'шести',
  'семи',
  'восьми',
  'девяти',
  'десяти',
  'одиннадцати',
  'двенадцати',
  'тринадцати',
  'четырнадцати',
  'пятнадцати',
  'шестнадцати',
  'семнадцати',
  'восемнадцати',
  'девятнадцати',
  'двадцати',
] as const

/** Genitive numeral word for 1–20 ("до восьми профилей"); digits beyond that. */
export function formatGenitiveNumeral(count: number): string {
  return GENITIVE_NUMERALS[count - 1] ?? String(count)
}
