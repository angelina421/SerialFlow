import { useLayoutEffect, useRef, useState } from "react";
import type { Messages } from "../../preferences/messages";
import { functions, parseCalculation } from "./calculation";
import type { formulaInputs } from "./formulaInputs";

type Props = {
  t: Messages["workflow"]; value: string; disabled: boolean;
  inputs: ReturnType<typeof formulaInputs>; change: (value: string) => void;
};

export function FormulaEditor({ t, value, disabled, inputs, change }: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [pos, setPos] = useState(value.length);
  useLayoutEffect(() => { box.current?.setSelectionRange(value.length, value.length); }, []);
  const rule = parseCalculation(value);
  const unknown = rule?.refs.filter(inputs.unknown);
  const typed = /[\p{L}_][\p{L}\p{N}_.\[\]]*$/u.exec(value.slice(0, pos))?.[0] ?? "";
  const matches = inputs.choices.filter(key => typed && key.toLowerCase().startsWith(typed.toLowerCase()));
  function insert(token: string, complete = false, wrap = false) {
    const el = box.current!;
    let start = el.selectionStart, end = el.selectionEnd;
    if (complete && start === end && matches.includes(token) && start === pos) start -= typed.length;
    const inserted = wrap ? token + "(" + value.slice(start, end) + ")" : token;
    const next = value.slice(0, start) + inserted + value.slice(end);
    if (next.length > 2048) return;
    change(next);
    el.focus();
    const caret = start + inserted.length - (wrap && start === end ? 1 : 0);
    setPos(caret);
    requestAnimationFrame(() => el.setSelectionRange(caret, caret));
  }
  return <section className="formula-editor">
    <label>{t.calculation}
      <textarea ref={box} rows={2} spellCheck={false} maxLength={2048} disabled={disabled}
        value={value} placeholder="result = (x + y) / 2"
        onSelect={e => setPos(e.currentTarget.selectionStart)}
        onChange={e => { change(e.target.value); setPos(e.target.selectionStart); }}
        onKeyDown={e => {
          if (e.key === "Tab" && !e.shiftKey && matches.length === 1 && matches[0] !== typed &&
            e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
            e.preventDefault(); insert(matches[0]!, true);
          }
        }}/>
    </label>
    {inputs.choices.length > 0 && <div className="formula-choices"><span>{t.input}</span>
      {inputs.choices.map(name => <button key={name} disabled={disabled} type="button"
        data-match={matches.includes(name)} onClick={() => insert(name, true)}>{name}</button>)}
    </div>}
    <div className="formula-ops">
      {["+", "-", "×", "÷", "%", "^", "(", ")", ",", "="].map(op => <button key={op} type="button"
        disabled={disabled} onClick={() => insert(op)}>{op}</button>)}
      <select aria-label={t.functions} value="" disabled={disabled}
        onChange={e => insert(e.target.value, false, true)}>
        <option value="" disabled>{t.functions}</option>
        {[...functions].map(([name, fn]) => <option key={name} value={name}>
          {name}({fn.count === 1 ? "x" : fn.count === 2 ? "x, y" : fn.count === 3 ? "x, min, max" : "x, …"})
        </option>)}
      </select>
      <span>{t.radians}</span>
    </div>
    <div className="formula-status" role="status">{!rule ? t.formulaSyntax : unknown?.length ?
      t.unknownInput + unknown.join(", ") : <>{t.output}<code>{rule.output}</code></>}</div>
  </section>;
}
