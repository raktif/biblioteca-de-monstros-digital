export function normalizeImportedName(value: string): string { return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR'); }

const segmenter = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });
function graphemes(value: string): string[] { return [...segmenter.segment(value)].map((item) => item.segment); }
function truncateGraphemes(value: string, max: number): string { return graphemes(value).slice(0, Math.max(0, max)).join('').trimEnd(); }

export function resolveImportedName(original: string, reserved: Iterable<string>, suffixWord = 'Importado', maxLength = 120): string {
  const used = new Set([...reserved].map(normalizeImportedName));
  const candidate = (index: number) => {
    const suffix = index === 0 ? '' : index === 1 ? ` - ${suffixWord}` : ` - ${suffixWord} (${index})`;
    return `${truncateGraphemes(original, maxLength - graphemes(suffix).length)}${suffix}`.trim();
  };
  for (let index = 0; index < 100_000; index += 1) {
    const value = candidate(index);
    if (!used.has(normalizeImportedName(value))) return value;
  }
  throw new Error('PACKAGE_NAME_RESOLUTION_FAILED');
}
