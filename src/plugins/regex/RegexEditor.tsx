import { useState, type ReactNode } from "react";
import type { Messages } from "../../preferences/messages";
import { generate, initialRecipe, kinds, readRecipe, validate, type Field, type Recipe } from "./visual";

type Props = {
  copy: Messages["regex"]; pattern: string; disabled: boolean;
  change: (pattern: string) => void; children: ReactNode;
};

export function RegexEditor({ copy, pattern, disabled, change, children }: Props) {
  const t = copy.builder;
  const [recipe, setRecipe] = useState(() => readRecipe(pattern));
  const [confirm, setConfirm] = useState(false);
  const error = recipe && validate(recipe);
  function update(next: Recipe) {
    setRecipe(next);
    if (!validate(next)) change(generate(next));
  }
  function visual() {
    const parsed = readRecipe(pattern);
    if (parsed) setRecipe(parsed);
    else if (!pattern) update(initialRecipe);
    else setConfirm(true);
  }
  function patch(index: number, value: Partial<Field>) {
    if (recipe) update({ ...recipe, fields: recipe.fields.map((f, i) => index === i ? { ...f, ...value } : f) });
  }
  function append() {
    if (!recipe) return;
    let n = recipe.fields.length + 1;
    while (recipe.fields.some(f => f.name === "ch" + n)) n++;
    update({ ...recipe, fields: [...recipe.fields, { name: "ch" + n, prefix: "", kind: "number" }] });
  }
  return <>
    <div className="rx-modes">
      <button type="button" aria-pressed={!!recipe} disabled={disabled || !!recipe} onClick={visual}>{t.visual}</button>
      <button type="button" aria-pressed={!recipe} onClick={() => { setConfirm(false); setRecipe(undefined); }}>{t.advanced}</button>
    </div>
    {confirm && <div className="rx-confirm"><p>{t.warning}</p>
      <button type="button" onClick={() => { setConfirm(false); update(initialRecipe); }} disabled={disabled}>{t.replace}</button>
      <button type="button" onClick={() => setConfirm(false)}>{t.cancel}</button>
    </div>}
    {recipe ? <div className="rx-recipe">
      <div className="rx-options">
        <label>{t.separator}<input value={recipe.separator} maxLength={16} disabled={disabled} placeholder={t.none}
          onChange={e => update({ ...recipe, separator: e.target.value })}/></label>
        <button type="button" disabled={disabled || recipe.fields.length >= 8} onClick={append}>
          ＋ {t.add} · {recipe.fields.length}/8
        </button>
      </div>
      <div className="rx-row rx-head" aria-hidden="true"><span>{t.name}</span><span>{t.prefix}</span><span>{t.type}</span></div>
      {recipe.fields.map((f, i) => <div key={i} className="rx-row">
        <input aria-label={t.name + " " + (i+1)} value={f.name} spellCheck={false} disabled={disabled}
          onChange={e => patch(i, { name: e.target.value })} maxLength={48}/>
        <input aria-label={t.prefix + " " + (i+1)} value={f.prefix} placeholder={t.none} spellCheck={false} disabled={disabled}
          onChange={e => patch(i, { prefix: e.target.value })} maxLength={64}/>
        <select aria-label={t.type + " " + (i+1)} value={f.kind} disabled={disabled}
          onChange={e => patch(i, { kind: e.target.value as Field["kind"] })}>
          {kinds.map(k => <option key={k} value={k}>{t[k]}</option>)}
        </select>
        <button type="button" className="icon-button" title={t.remove + " " + f.name}
          disabled={disabled || recipe.fields.length === 1}
          onClick={() => update({ ...recipe, fields: recipe.fields.filter((_, index) => index !== i) })}>×</button>
      </div>)}
      {error ? <p role="alert">{t[error]} {t.unsaved}</p> :
        <details><summary>{t.generated}</summary><code>{pattern}</code></details>}
    </div> : <label>{copy.pattern}
      <textarea spellCheck={false} rows={4} value={pattern} maxLength={2048} disabled={disabled}
        onChange={e => { setConfirm(false); change(e.target.value); }}/>
    </label>}
    {!error && children}
  </>;
}
