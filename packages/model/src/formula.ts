/** A formula that has been understood. Gives `NaN` where it has no value. */
export type Formula = (variables: Readonly<Record<string, number>>) => number;

const FUNCTIONS: Readonly<Record<string, (x: number) => number>> = {
  sqrt: Math.sqrt,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  abs: Math.abs,
};
const CONSTANTS: Readonly<Record<string, number>> = { pi: Math.PI, e: Math.E };
const MAX_DEPTH = 50;

/**
 * Understands formulas such as "2x + 3" or "5*(1 - exp(-t/0.1))". Nothing in it
 * is ever executed as program code. Returns `undefined` if it has a mistake or
 * uses a name that is not in `names`.
 */
export function parseFormula(text: string, names: readonly string[]): Formula | undefined {
  const plain = text
    .replaceAll("−", "-")
    .replace(/[×·]/g, "*")
    .replaceAll("÷", "/")
    .replaceAll("²", "^2")
    .replaceAll("³", "^3")
    .replaceAll("√", " sqrt ")
    .replaceAll("π", " pi ")
    // No function has two arguments, so a comma can only be a decimal sign.
    .replaceAll(",", ".");
  const tokens = plain.match(
    /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z][A-Za-z0-9]*|[-+*/^()]|\S/g,
  );
  if (!tokens) return undefined;
  let at = 0;
  let depth = 0;
  const wrong = () => new SyntaxError("This formula cannot be read.");
  const take = (token: string) => {
    if (tokens[at] !== token) return false;
    at += 1;
    return true;
  };

  const sum = (): Formula => {
    let left = product();
    for (;;) {
      const [before, sign] = [left, tokens[at]];
      if (sign !== "+" && sign !== "-") return left;
      at += 1;
      const right = product();
      left = sign === "+" ? (v) => before(v) + right(v) : (v) => before(v) - right(v);
    }
  };
  const product = (): Formula => {
    let left = signed();
    for (;;) {
      const before = left;
      if (take("/")) {
        const right = signed();
        left = (v) => before(v) / right(v);
      } else if (take("*")) {
        const right = signed();
        left = (v) => before(v) * right(v);
      } else if (/^[A-Za-z(]/.test(tokens[at] ?? "")) {
        // "2x" and "3(x + 1)" mean a multiplication.
        const right = power();
        left = (v) => before(v) * right(v);
      } else return left;
    }
  };
  const signed = (): Formula => {
    if (take("+")) return signed();
    if (!take("-")) return power();
    const value = signed();
    return (v) => -value(v);
  };
  const power = (): Formula => {
    const base = atom();
    if (!take("^")) return base;
    // From right to left: 2^3^2 is 2^9.
    const exponent = signed();
    return (v) => base(v) ** exponent(v);
  };
  /** What follows a function without brackets: everything that is multiplied without a sign. */
  const argument = (): Formula => {
    let left = power();
    for (;;) {
      const [before, next = ""] = [left, tokens[at]];
      if (!/^[A-Za-z(]/.test(next) || Object.hasOwn(FUNCTIONS, next.toLowerCase())) return left;
      const right = power();
      left = (v) => before(v) * right(v);
    }
  };
  const atom = (): Formula => {
    depth += 1;
    if (depth > MAX_DEPTH) throw wrong();
    const token = tokens[at];
    at += 1;
    let result: Formula;
    if (token === "(") {
      result = sum();
      if (!take(")")) throw wrong();
    } else if (token !== undefined && /^[\d.]/.test(token) && Number.isFinite(Number(token))) {
      const value = Number(token);
      result = () => value;
    } else {
      const name = names.find((one) => one.toLowerCase() === token?.toLowerCase());
      const word = token?.toLowerCase() ?? "";
      const run = Object.hasOwn(FUNCTIONS, word) ? FUNCTIONS[word] : undefined;
      if (name !== undefined) result = (v) => v[name] ?? Number.NaN;
      else if (run) {
        // "sin 2x" is the sine of 2x, but "√2x" is x times the root of 2.
        const inner = word === "sqrt" || tokens[at] === "(" ? atom() : argument();
        result = (v) => run(inner(v));
      } else if (Object.hasOwn(CONSTANTS, word)) {
        const value = CONSTANTS[word] ?? Number.NaN;
        result = () => value;
      } else throw wrong();
    }
    depth -= 1;
    return result;
  };

  try {
    const result = sum();
    return at === tokens.length ? result : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
