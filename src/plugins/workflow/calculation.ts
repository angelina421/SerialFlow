import type { Values } from "../regex/useRegexParser";

type Read = (values: Values) => number;
export type Calculation = {
  output: string; refs: string[]; op: "math" | "hex" | "crc16"; read: Read;
};

const identifier = /^[\p{L}_][\p{L}\p{N}_.\[\]]*/u;
const numeric = /^(?:0x[\da-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)/i;

type NumericFunction = { count: number; apply: (...args: number[]) => number };
// A count of zero denotes a nonempty variadic call.
export const functions = new Map<string, NumericFunction>();
for (const [name, apply] of Object.entries({
  abs: Math.abs, sqrt: Math.sqrt, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  exp: Math.exp, ln: Math.log, log10: Math.log10, log2: Math.log2,
})) functions.set(name, { count: 1, apply });
functions.set("pow", { count: 2, apply: Math.pow });
functions.set("atan2", { count: 2, apply: Math.atan2 });
functions.set("clamp", { count: 3, apply: (x, lo, hi) => lo <= hi ? Math.max(lo, Math.min(hi, x)) : NaN });
functions.set("min", { count: 0, apply: Math.min });
functions.set("max", { count: 0, apply: Math.max });
functions.set("avg", { count: 0, apply: (...xs) => xs.reduce((sum, x) => sum + x, 0) / xs.length });
functions.set("hypot", { count: 0, apply: Math.hypot });

// Compile once per graph edit. Only numeric operations and own channel names
// are allowed. A dot in a reference is part of the key, never property access.
export function parseCalculation(text: string): Calculation | undefined {
  if (text.length > 2048) return;
  const parts = text.replaceAll("＝", "=").split("=");
  const output = parts.length === 1 ? "result" : parts.shift()!.trim();
  if (parts.length !== 1 || !/^[\p{L}_][\p{L}\p{N}_]{0,47}$/u.test(output)) return;
  let rest = parts[0]!.trim().replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-");
  const refs = new Set<string>();
  const command = /^(hex|crc16)\s+/.exec(rest);
  if (command) rest = rest.slice(command[0].length);
  let budget = 256;
  function take(token: string) {
    if (!rest.startsWith(token)) return false;
    rest = rest.slice(token.length).trimStart();
    return true;
  }
  function atom(): Read | undefined {
    if (--budget < 0) return;
    if (take("(")) {
      const inner = expression(0);
      return take(")") ? inner : undefined;
    }
    if (take("+")) return expression(2);
    if (take("-")) {
      const next = expression(2);
      return next && (values => -next(values));
    }
    const literal = numeric.exec(rest)?.[0];
    if (literal) {
      take(literal);
      const value = Number(literal);
      return Number.isFinite(value) ? () => value : undefined;
    }
    const name = identifier.exec(rest)?.[0];
    if (!name) return;
    take(name);
    if (take("(")) {
      const fn = functions.get(name.toLowerCase());
      if (!fn) return;
      const args: Read[] = [];
      do {
        const arg = expression(0);
        if (!arg || args.length >= 64) return;
        args.push(arg);
      } while (take(","));
      if (!take(")") || (fn.count && fn.count !== args.length)) return;
      return values => {
        const numbers = args.map(arg => arg(values));
        return numbers.every(Number.isFinite) ? fn.apply(...numbers) : NaN;
      };
    }
    refs.add(name);
    return values => Object.hasOwn(values, name) ? values[name]! : NaN;
  }
  function expression(min: number): Read | undefined {
    let left = atom();
    if (!left) return;
    while (rest) {
      const op = rest[0]!;
      const priority = op === "+" || op === "-" ? 1 : op === "*" || op === "/" || op === "%" ? 2 : op === "^" ? 3 : 0;
      if (priority <= min) break;
      take(op);
      const a: Read = left, b = expression(op === "^" ? priority - 1 : priority);
      if (!b) return;
      left = values => {
        const x = a(values), y = b(values);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return NaN;
        return op === "+" ? x+y : op === "-" ? x-y : op === "*" ? x*y : op === "/" ? x/y : op === "%" ? x%y : x**y;
      };
    }
    return left;
  }
  const read = expression(0);
  if (!read) return;
  if (command?.[1] === "crc16") {
    const bytes = [read];
    while (take(",")) {
      const next = expression(0);
      if (!next || bytes.length >= 64) return;
      bytes.push(next);
    }
    if (rest) return;
    return { output, refs: [...refs], op: "crc16", read: values => {
      let result = 0xffff;
      for (const get of bytes) {
        const byte = get(values);
        if (!Number.isInteger(byte) || byte < 0 || byte > 255) return NaN;
        result ^= byte;
        for (let bit = 0; bit < 8; bit++) result = (result >>> 1) ^ (result & 1 ? 0xa001 : 0);
      }
      return result;
    }};
  }
  if (rest) return;
  return { output, refs: [...refs], op: command ? "hex" : "math", read };
}

export function calculate(rule: Calculation, values: Values): Values {
  const value = rule.read(values);
  return (rule.op === "hex" ? Number.isSafeInteger(value) : Number.isFinite(value)) ? { [rule.output]: value } : {};
}

export function formatResult(value: number, digits: number) {
  return (value < 0 ? "-0x" : "0x") + Math.abs(value).toString(16).toUpperCase().padStart(digits, "0");
}
