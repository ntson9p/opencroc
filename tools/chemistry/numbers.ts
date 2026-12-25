export interface PrintedNumber {
  readonly value: number;
  readonly negative: boolean;
}

/**
 * All numbers that somebody may read in a quoted text. "1 465" may be one number or two
 * columns of a table, so it gives both. "88.29 20.7" can only be two.
 */
export function numbersIn(text: string): PrintedNumber[] {
  const plain = text.replace(/−/g, "-");
  const pieces = [...plain.matchAll(/\d+(?:\.\d+)?|\.\d+/g)].map((match) => ({
    digits: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
  return pieces.flatMap(({ digits, start, end }, index) => {
    // "8.2-10.0" is a range, not a minus.
    const negative = /(^|[^\p{L}\p{N}.])-$/u.test(plain.slice(0, start));
    const found = [Number(digits)];

    // Groups of three digits, with a space or comma between them.
    let [whole, last] = [digits, end];
    if (/^\d{1,3}$/.test(digits)) {
      for (const next of pieces.slice(index + 1)) {
        const joined = next.start === last + 1 && /[\s,]/.test(plain[last] ?? "");
        if (!joined || !/^\d{3}(\.\d+)?$/.test(next.digits) || whole.includes(".")) break;
        whole += next.digits;
        last = next.end;
        found.push(Number(whole));
      }
    }

    const rest = plain.slice(end);
    // "1,54", and "4'3" in old books.
    const decimals = digits.includes(".") ? undefined : /^[,'’](\d+)(?![.\d])/.exec(rest)?.[1];
    if (decimals) found.push(Number(`${digits}.${decimals}`));
    const power = /^\s*[x×]\s*10\s*([+-]?\d+)/i.exec(rest)?.[1];
    if (power) found.push(Number(`${digits}e${power}`));
    return found.map((value) => ({ value, negative }));
  });
}
