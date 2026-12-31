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

/**
 * A time typed in milliseconds: "300", "300 ms" as the field's own example writes it, or "0,3 s". Emptied it is 0;
 * what is not a time leaves `before`.
 */
export function millis(typed: string, before = 0): number {
  const m = /^(.*?)\s*(ms|s)?$/i.exec(typed.trim())!;
  if (m[1] === "") return m[2] ? before : 0;
  const n = calc(m[1]);
  return n === null || n < 0 ? before : Math.round(m[2]?.toLowerCase() === "s" ? n * 1000 : n);
}
