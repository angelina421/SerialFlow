import { readSignal } from "./generator";
import { inputName, type Graph } from "./graph";
import { parseCalculation } from "./calculation";

export function formulaInputs(graph: Graph, id: string, captures: Map<string, { names: string[] }>) {
  const edges = graph.edges.filter(e => e.to === id);
  const names = edges.map(e => {
    if (e.field) return [e.field];
    const n = graph.nodes.find(item => item.id === e.from)!;
    if (n.kind === "generator") { const s=readSignal(n.config); return s ? [s.field] : undefined; }
    if (n.kind === "regex") return captures.get(n.id)?.names;
    if (n.kind === "calculate") {
      const rule = parseCalculation(n.config);
      return rule ? [rule.output] : undefined;
    }
    return undefined;
  });
  const counts = new Map<string, number>();
  for (const group of names) for (const key of group ?? []) counts.set(key, (counts.get(key) ?? 0) + 1);
  const allowed = new Set<string>();
  const groups = names.map((group, i) => (group ?? []).map(key => {
    const qualified = inputName(i) + "." + key;
    if (names.length > 1) allowed.add(qualified);
    if (counts.get(key) === 1) allowed.add(key);
    return counts.get(key) === 1 ? key : qualified;
  }));
  const known = names.length > 0 && names.every(Boolean);
  return { groups, choices: groups.flat(), unknown: (ref: string) => !allowed.has(ref) && (known || (counts.get(ref) ?? 0) > 1) };
}
