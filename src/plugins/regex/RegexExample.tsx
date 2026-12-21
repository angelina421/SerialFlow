import { compileBinary } from "../workflow/binary";
import { useEffect, useState } from "react";
import type { Graph } from "../workflow/graph";
import type { Messages } from "../../preferences/messages";
import type { Values } from "./useRegexParser";

type Example = { names: string[]; line: string | null; error?: string };
type Request = { id: string; pattern: string; frameBytes?: number };
type Details = Example & Request;

export function useRegexExamples(graph: Graph) {
  const [info, setInfo] = useState(new Map<string, Details>());
  const requests = graph.nodes.filter(n => n.kind === "regex" && n.binary === undefined).map(n => {
    const rx = graph.edges.find(e => e.to === n.id)?.from;
    const size = graph.nodes.find(parent => parent.id === rx && parent.kind === "source")?.config;
    return { id: n.id, pattern: n.config, frameBytes: size ? Number(size) : undefined };
  });
  const key = JSON.stringify(requests);
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const next = new Map<string, Details>();
      for (const req of requests) {
        if (cancelled) return;
        const old = info.get(req.id);
        if (old && old.pattern === req.pattern && old.frameBytes === req.frameBytes) {
          next.set(req.id, old);
          continue;
        }
        const core = window.__TAURI__?.core;
        try {
          if (!core) throw "unavailable";
          const result = await core.invoke<Example>("regex_example", { pattern: req.pattern, frameBytes: req.frameBytes });
          next.set(req.id, { ...req, ...result });
        } catch (reason) {
          next.set(req.id, { ...req, names: [], line: null, error: String(reason) });
        }
      }
      if (!cancelled) setInfo(next);
    }, 160);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [key]);
  const all=new Map(info);
  for (const n of graph.nodes) if (n.binary!==undefined) {
    all.set(n.id,{id:n.id,pattern:n.binary,names:compileBinary(n.binary)?.names ?? [],line:null});
  }
  return all;
}

export function RegexExample({ details, copy }: { details?: Details; copy: Messages["regex"] }) {
  const [custom, setCustom] = useState<string | null>(null);
  const line = custom ?? details?.line ?? "";
  const [result, setResult] = useState<{ values?: Values; error?: string }>();
  const errorText = (key: string) => Object.hasOwn(copy.errors, key) ? copy.errors[key as keyof typeof copy.errors] : key;
  useEffect(() => {
    setResult(undefined);
    const core = window.__TAURI__?.core;
    if (!core || !details || details.error || !line) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const values = await core.invoke<Values | null>("regex_preview", {
          pattern: details.pattern, line, frameBytes: details.frameBytes, kind: "regex",
        });
        if (!cancelled) setResult(values ? { values } : { error: copy.noMatch });
      } catch (reason) {
        if (!cancelled) setResult({ error: String(reason) });
      }
    }, 100);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [details, line, copy]);
  const error = details?.error ?? result?.error;
  return <section className="regex-example">
    <div>
      <strong>{details?.frameBytes ? copy.hexLine : copy.line}</strong>
      <button type="button" disabled={!details?.line || custom === null} onClick={() => setCustom(null)}>{copy.restore}</button>
    </div>
    <input aria-label={copy.line} value={line} maxLength={4096} placeholder={copy.paste}
      spellCheck={false} onChange={e => setCustom(e.target.value)} />
    {error ? <p role="alert">{errorText(error)}</p> : result?.values ?
      <div className="regex-values" role="status"><strong>{copy.success}</strong>
        {details?.names.map(name => <code key={name}>{name} = {Object.hasOwn(result.values!, name) ? result.values![name] : "—"}</code>)}
      </div> : details && !details.line && !line ? <p>{copy.noExample}</p> : null}
  </section>;
}
