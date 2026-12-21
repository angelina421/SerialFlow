import { compileFrame } from "./frame";
import type { ParsedBatch, Values } from "../regex/useRegexParser";

export const defaultBinary = "hex:AA 55 {ch1:f32le} {ch2:f32le} 0D 0A";

export function compileBinary(config: string) {
  if (!config.startsWith("hex:") || config.length > 2048) return;
  const frame = compileFrame(config);
  if (!frame || frame.refs.length > 8 || new Set(frame.refs).size !== frame.refs.length) return;
  const fixed: [number,number][] = [];
  const fields: {offset:number; name:string; format:string}[] = [];
  let size = 0;
  for (const part of frame.parts) {
    if (Array.isArray(part)) {
      for (const byte of part) fixed.push([size++,byte]);
    } else {
      const format = part.format!;
      fields.push({offset:size,name:part.ref,format});
      size += format.endsWith("8") ? 1 : format.includes("16") ? 2 : 4;
    }
  }
  const header = Array.isArray(frame.parts[0]) && frame.parts[0].length > 0;
  function decode(view:DataView, start:number) {
    const values:Values = Object.create(null);
    for (const {offset,name,format} of fields) {
      const i=start+offset, le=format.endsWith("le");
      const value=format==="u8" ? view.getUint8(i) : format==="i8" ? view.getInt8(i)
        : format.startsWith("i16") ? view.getInt16(i,le) : format.startsWith("u16") ? view.getUint16(i,le)
        : format.startsWith("i32") ? view.getInt32(i,le) : format.startsWith("u32") ? view.getUint32(i,le)
        : view.getFloat32(i,le);
      if (!Number.isFinite(value)) return;
      values[name]=value;
    }
    return values;
  }
  // Each decoder in a run owns its own partial frame, even on a shared RX.
  function stream() {
    let tail=new Uint8Array(0), gap=false, lost=false;
    return (bytes:number[],overrun=false):ParsedBatch => {
      const batch:ParsedBatch={samples:[],breaks:[],invalid:0,unmatched:0,dropped:0};
      if (overrun) {
        tail=new Uint8Array(0);
        gap=true;
        lost=!header;
        batch.dropped++;
      }
      if (lost) return {...batch,lostAlignment:true};
      const data=new Uint8Array(tail.length+bytes.length);
      data.set(tail);
      data.set(bytes,tail.length);
      const view=new DataView(data.buffer);
      // Once the output bound is reached keep scanning for alignment, but
      // avoid materialising objects that cannot be delivered to a consumer.
      let i=0;
      while (i+size<=data.length) {
        if (fixed.some(([at,byte])=>data[i+at]!==byte)) {
          if (!gap) batch.unmatched++;
          gap=true;
          i++;
          continue;
        }
        if (batch.samples.length>=512) {batch.dropped++;gap=true;i+=size;continue;}
        const values=decode(view,i);
        i+=size;
        if (!values) {batch.invalid++;gap=true;continue;}
        if (gap) batch.breaks!.push(batch.samples.length);
        batch.samples.push(values);
        gap=false;
      }
      tail=data.slice(i);
      return batch;
    };
  }
  return {size,header,stream,names:frame.refs};
}
