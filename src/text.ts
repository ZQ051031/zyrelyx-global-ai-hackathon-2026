const stop = new Set('a an and are as at be been by can could do does did for from had has have how in into is it its may of on or our should than that the their them these they this those through to using use was were what when where which who will with would you your'.split(' '));

export function terms(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length >= 2 && !stop.has(word))
    .map((word) => word.length > 4 ? word.replace(/ies$/, 'y').replace(/(?<!s)s$/, '') : word));
}

export function overlap(left: Set<string>, right: Set<string>): number {
  return [...left].filter((word) => right.has(word)).length;
}

export function sentences(text: string): string[] {
  return [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)]
    .map(({ segment }) => segment.trim())
    .filter((sentence) => sentence.length >= 45 && sentence.length <= 650);
}

export function plain(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
