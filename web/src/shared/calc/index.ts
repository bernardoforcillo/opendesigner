/**
 * What is typed in a numeric field, worked out: "12,5" and "12.5" are twelve and a half, "100+20" is 120, with + - * /
 * and brackets. null for what is not a number or a complete sum. The comma is always the decimal one: the fields never
 * write a thousands separator, and read as one it made 125 of 12,5 without a word.
 */
export function calc(typed: string): number | null {
  const s = typed.replace(/\s+/g, "").replace(/,/g, ".");
  let i = 0;
  const factor = (): number => {
    if (s[i] === "-" || s[i] === "+") return s[i++] === "-" ? -factor() : factor();
    if (s[i] === "(") {
      i++;
      const v = sum();
      return s[i++] === ")" ? v : NaN;
    }
    const n = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i))?.[0];
    if (n === undefined) return NaN;
    i += n.length;
    return Number(n);
  };
  const product = (): number => {
    let v = factor();
    while (s[i] === "*" || s[i] === "/") v = s[i++] === "*" ? v * factor() : v / factor();
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (s[i] === "+" || s[i] === "-") v = s[i++] === "+" ? v + product() : v - product();
    return v;
  };
  const v = sum();
  return i === s.length && Number.isFinite(v) ? v : null;
}

/** Whether a text can be the beginning of one: what a numeric field lets through while it is typed. */
export const isCalc = (typed: string): boolean => /^[\d\s.,+\-*/()]*$/.test(typed);
