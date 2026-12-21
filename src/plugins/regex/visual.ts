const types = {
  number: "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?",
  integer: "[+-]?\\d+",
  decimal: "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)",
  hex: "0[xX][0-9a-fA-F]+",
};
export const kinds = Object.keys(types) as (keyof typeof types)[];
export type Field = { name: string; prefix: string; kind: keyof typeof types };
export type Recipe = { fields: Field[]; separator: string };
export const initialRecipe: Recipe = { fields: [{ name: "temp", prefix: "Temp=", kind: "number" }], separator: "," };

function literal(s: string) {
  return s.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
}
function decode(s: string) {
  return s.replace(/\\(.)/gu, "$1");
}

// Prevent a final integer or decimal capture silently truncating 12.5 or 12e3.
function endGuard(kind: Field["kind"]) {
  if (kind === "integer" || kind === "decimal") return "(?:$|[^0-9.eE])";
  return "";
}

export function generate({ fields, separator }: Recipe) {
  return fields.map(f => literal(f.prefix) + "(?<" + f.name + ">" + types[f.kind] + ")")
    .join("(?:" + literal(separator) + ")") + endGuard(fields[fields.length - 1]!.kind);
}

export function validate(recipe: Recipe) {
  const names = new Set<string>();
  for (const [i, f] of recipe.fields.entries()) {
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(f.name)) return "badName";
    if (names.has(f.name)) return "duplicate";
    if (i && !recipe.separator && !f.prefix) return "ambiguous";
    names.add(f.name);
  }
  if (new TextEncoder().encode(generate(recipe)).length > 1024) return "tooLong";
}

// Only offer a visual round trip if it preserves every byte of the expression.
// A noncapturing group marks the literal separator independently of prefixes.
export function readRecipe(pattern: string): Recipe | undefined {
  const fields: Field[] = [];
  let rest = pattern, separator = ",";
  while (rest && fields.length < 8) {
    if (fields.length) {
      const part = /^\(\?:((?:\\.|[^\\)])*)\)/u.exec(rest);
      if (!part) return;
      separator = decode(part[1]!);
      rest = rest.slice(part[0].length);
    }
    const head = /^((?:\\.|[^\\(])*)\(\?<([\p{L}_][\p{L}\p{N}_]*)>/u.exec(rest);
    if (!head) return;
    rest = rest.slice(head[0].length);
    const kind = kinds.find(k => rest.startsWith(types[k] + ")"));
    if (!kind) return;
    fields.push({ name: head[2]!, prefix: decode(head[1]!), kind });
    rest = rest.slice(types[kind].length + 1);
    if (rest === endGuard(kind)) rest = "";
  }
  const recipe = { fields, separator };
  if (fields.length && !rest && !validate(recipe) && generate(recipe) === pattern) return recipe;
}
