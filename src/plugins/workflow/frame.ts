import { maxSendBytes } from "../../serial/traffic";
import type { Values } from "../regex/useRegexParser";

export const formats = ["u8", "i8", "u16le", "u16be", "i16le", "i16be", "u32le", "u32be", "i32le", "i32be", "f32le", "f32be"] as const;
type Format = typeof formats[number];
type Part = number[] | { ref: string; format?: Format };
const encoder = new TextEncoder();

export function autoFrame(hex: boolean, keys: string[]) {
  return hex ? keys.map(k => "{" + k + ":f32le}").join(" ")
    : keys.map(k => k + "={" + k + "}").join(",") + "\\r\\n";
}

// Compile literals and placeholders once. No template content is executable.
export function compileFrame(config: string, keys: string[] = []) {
  const auto = config === "hex" || config === "text";
  const hex = config === "hex" || config.startsWith("hex:");
  if (!auto && !hex && !config.startsWith("text:")) return;
  const template = auto ? autoFrame(hex, keys) : config.slice(config.indexOf(":")+1);
  const parts: Part[] = [];
  const refs: string[] = [];
  for (const token of template.split(/(\{[^{}]*\})/u)) {
    if (!token) continue;
    if (/^\{[^{}]+\}$/u.test(token)) {
      const [ref, fmt = "u8", ...extra] = token.slice(1,-1).split(":");
      if (!ref || extra.length || !/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(ref)
        || (hex ? !formats.includes(fmt as Format) : token.includes(":"))) return;
      refs.push(ref);
      parts.push({ref, format: hex ? fmt as Format : undefined});
    } else if (/[{}]/.test(token)) return;
    else if (hex) {
      const compact = token.replace(/\s/g, "");
      if (!/^(?:[0-9a-f]{2})*$/i.test(compact)) return;
      parts.push((compact.match(/../g) ?? []).map(byte => parseInt(byte,16)));
    } else {
      const escapes: Record<string,string> = {r:"\r", n:"\n", t:"\t", "\\":"\\"};
      parts.push([...encoder.encode(token.replace(/\\([rnt\\])/g, (_, key: string) => escapes[key]!))]);
    }
  }
  if (!refs.length) return;
  function encode(values: Values) {
    const bytes: number[] = [];
    for (const part of parts) {
      if (Array.isArray(part)) bytes.push(...part);
      else {
        const value = values[part.ref];
        if (value === undefined || !Number.isFinite(value)) return;
        if (!part.format) bytes.push(...encoder.encode(String(value)));
        else {
          const format = part.format;
          const width = format.endsWith("8") ? 1 : format.includes("16") ? 2 : 4;
          const data = new DataView(new ArrayBuffer(width));
          const le = format.endsWith("le");
          if (format.startsWith("f")) {
            if (!Number.isFinite(Math.fround(value))) return;
            data.setFloat32(0,value,le);
          } else {
            const limit = 2 ** (width*8 - (format.startsWith("i") ? 1 : 0));
            if (!Number.isInteger(value) || value >= limit || value < (format.startsWith("i") ? -limit : 0)) return;
            if (width === 1) data.setUint8(0,value);
            else if (width === 2) data.setUint16(0,value,le);
            else data.setUint32(0,value,le);
          }
          bytes.push(...new Uint8Array(data.buffer));
        }
      }
      if (bytes.length > maxSendBytes) return;
    }
    return bytes;
  }
  return {refs, encode, hex, template, parts};
}

export function framePreview(bytes: number[], hex: boolean) {
  return hex ? bytes.map(n => n.toString(16).padStart(2,"0").toUpperCase()).join(" ")
    : JSON.stringify(new TextDecoder().decode(new Uint8Array(bytes))).slice(1,-1);
}
