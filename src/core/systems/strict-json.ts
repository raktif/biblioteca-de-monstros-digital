export interface StrictJsonErrorCodes {
  invalid: string;
  duplicateKey: string;
  tooDeep: string;
}

/** Parses JSON while rejecting duplicate keys and excessive nesting. */
export function parseStrictJson(source: string, codes: StrictJsonErrorCodes = {
  invalid: 'PACKAGE_JSON_INVALID', duplicateKey: 'PACKAGE_JSON_DUPLICATE_KEY', tooDeep: 'PACKAGE_JSON_TOO_DEEP',
}): unknown {
  let index = 0;
  const fail = (code = codes.invalid): never => { throw new Error(code); };
  const whitespace = () => { while (/[ \t\r\n]/.test(source[index] ?? '')) index++; };
  const string = (): string => {
    const start = index;
    if (source[index++] !== '"') fail();
    while (index < source.length) {
      const char = source[index++];
      if (char === '"') {
        try { return JSON.parse(source.slice(start, index)) as string; } catch { return fail(); }
      }
      if (char === '\\') index++;
      else if (char.charCodeAt(0) < 0x20) fail();
    }
    return fail();
  };
  const value = (depth: number): unknown => {
    if (depth > 64) fail(codes.tooDeep);
    whitespace();
    const char = source[index];
    if (char === '{') {
      index++; whitespace();
      const object: Record<string, unknown> = {};
      const keys = new Set<string>();
      if (source[index] === '}') { index++; return object; }
      while (true) {
        whitespace();
        if (source[index] !== '"') fail();
        const key = string();
        if (keys.has(key)) fail(codes.duplicateKey);
        keys.add(key); whitespace();
        if (source[index++] !== ':') fail();
        Object.defineProperty(object, key, { value: value(depth + 1), enumerable: true, configurable: true, writable: true });
        whitespace();
        const separator = source[index++];
        if (separator === '}') return object;
        if (separator !== ',') fail();
      }
    }
    if (char === '[') {
      index++; whitespace(); const array: unknown[] = [];
      if (source[index] === ']') { index++; return array; }
      while (true) {
        array.push(value(depth + 1)); whitespace();
        const separator = source[index++];
        if (separator === ']') return array;
        if (separator !== ',') fail();
      }
    }
    if (char === '"') return string();
    const tail = source.slice(index);
    const literal = /^(?:true|false|null)/.exec(tail);
    if (literal) { index += literal[0].length; return literal[0] === 'true' ? true : literal[0] === 'false' ? false : null; }
    const numeric = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(tail);
    if (numeric) {
      const number = Number(numeric[0]);
      if (!Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number))) fail();
      index += numeric[0].length;
      return number;
    }
    return fail();
  };
  const parsed = value(0);
  whitespace();
  if (index !== source.length) fail();
  return parsed;
}
