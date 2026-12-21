import { formats } from "./frame";

export const types = ["u8","i8","u16","i16","u32","i32","f32"] as const;
export type Field = { name: string; type: string; endian: string; label: string };
export type Layout = { fields: Field[]; gaps: string[]; tail: string };

// Keep literal bytes at their position in the packet. Text labels such as
// "T=" travel with the field, while punctuation stays between fields.
export function readLayout(template: string, hex: boolean): Layout | undefined {
  const fields: Field[] = [], gaps: string[] = [];
  let cursor = 0;
  for (const match of template.matchAll(/\{([\p{L}_][\p{L}\p{N}_.]*)(?::([a-z0-9]+))?\}/gu)) {
    const before = template.slice(cursor,match.index);
    const fmt = match[2] ?? "u8";
    if (/[{}]/.test(before) || (hex ? !formats.some(f => f === fmt) : !!match[2])) return;
    const label = hex ? "" : before.match(/[\p{L}\p{N}_.-]+\s*[=:]\s*$/u)?.[0] ?? "";
    fields.push({name:match[1]!, type:fmt.replace(/(le|be)$/,""), endian:fmt.endsWith("be") ? "be" : "le", label});
    gaps.push(before.slice(0,before.length-label.length));
    cursor = match.index + match[0].length;
  }
  const tail = template.slice(cursor);
  return /[{}]/.test(tail) ? undefined : {fields,gaps,tail};
}

export function writeLayout(layout: Layout, hex: boolean) {
  return layout.fields.map(({name,type,endian,label}, i) => {
    const suffix = hex ? ":" + type + (type.endsWith("8") ? "" : endian) : "";
    return layout.gaps[i]! + label + "{" + name + suffix + "}";
  }).join("") + layout.tail;
}

export function reorder(layout: Layout, from: number, to: number) {
  const fields = layout.fields.slice();
  fields.splice(to,0,fields.splice(from,1)[0]!);
  return {...layout,fields};
}
