"use client";

import { createContext, useActionState, useContext, useEffect, useId, useRef, useTransition } from "react";
import type { FormState } from "@/server/web/form";

type Action = (state: FormState, f: FormData) => Promise<FormState>;
const FieldErrors = createContext<Record<string, string>>({});
const Pending = createContext(false);

/**
 * Formulário ligado a uma Server Action, com mensagens de erro/sucesso e estado de envio.
 * O envio é feito manualmente (startTransition) e não pelo atributo action do <form>:
 * no React 19 o form nativo é limpo depois de cada envio, e a pessoa perderia o que
 * digitou quando a validação recusa um campo. Só limpa quando resetOnOk e deu certo.
 */
export function ActionForm({ action, children, className = "form", resetOnOk = false, confirm, onOk, ...rest }: {
  action: Action; children: React.ReactNode; className?: string; resetOnOk?: boolean; confirm?: string;
  onOk?: () => void;   // chamado depois de cada envio que deu certo (ex.: fechar a janela)
} & Omit<React.FormHTMLAttributes<HTMLFormElement>, "action" | "onSubmit">) {
  const [state, dispatch] = useActionState(action, undefined);
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok && resetOnOk) ref.current?.reset(); }, [state, resetOnOk]);
  const okRef = useRef(onOk);
  useEffect(() => { okRef.current = onOk; });
  useEffect(() => { if (state?.ok) okRef.current?.(); }, [state]);
  useEffect(() => {
    if (!state?.fields) return;
    const first = Object.keys(state.fields)[0];
    ref.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }, [state]);
  return (
    <form ref={ref} className={className} noValidate {...rest}
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        if (confirm && !window.confirm(confirm)) return;
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
        const data = new FormData(e.currentTarget, submitter);   // inclui o botão clicado (name/value)
        startTransition(() => dispatch(data));
      }}>
      {state?.error && <div className="alert error" role="alert">{state.error}</div>}
      {state?.ok && state.message && <div className="alert ok" role="status">{state.message}</div>}
      <Pending.Provider value={pending}>
        <FieldErrors.Provider value={state?.fields ?? {}}>{children}</FieldErrors.Provider>
      </Pending.Provider>
    </form>
  );
}

export function Field({ name, label, help, required, children, ...input }: {
  name: string; label: string; help?: string; children?: React.ReactNode;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const errors = useContext(FieldErrors);
  const err = errors[name];
  const uid = useId();
  // id único: duas janelas abertas na mesma página podem ter o mesmo campo (ex.: "amount")
  const id = children ? `f-${name}` : `f-${name}-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}{required && <span aria-hidden> *</span>}</label>
      {children ?? <input id={id} name={name} required={required} aria-invalid={err ? true : undefined}
        aria-describedby={err ? `${id}-err` : help ? `${id}-help` : undefined} {...input} />}
      {help && !err && <span className="help" id={`${id}-help`}>{help}</span>}
      {err && <span className="err" id={`${id}-err`}>{err}</span>}
    </div>
  );
}

export function SelectField({ name, label, options, defaultValue, help }: {
  name: string; label: string; options: { value: string; label: string }[]; defaultValue?: string; help?: string;
}) {
  const errors = useContext(FieldErrors);
  const id = `f-${name}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;   // único: pode haver duas janelas com o mesmo campo
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} name={name} defaultValue={defaultValue}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {help && <span className="help">{help}</span>}
      {errors[name] && <span className="err">{errors[name]}</span>}
    </div>
  );
}

export function Submit({ children, className = "btn btn-primary", pendingText = "Salvando…" }: {
  children: React.ReactNode; className?: string; pendingText?: string;
}) {
  const pending = useContext(Pending);
  return <button type="submit" className={className} disabled={pending} aria-busy={pending}>{pending ? pendingText : children}</button>;
}
