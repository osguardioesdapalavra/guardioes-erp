"use client";

import { useRef, useState } from "react";

/**
 * Endereço com CEP primeiro: ao completar os 8 dígitos, busca rua, bairro, cidade e UF (ViaCEP, direto do navegador)
 * e leva o cursor para o Número. Tudo continua editável; se o CEP não existir ou a busca falhar, preenche à mão.
 * `names` deixa usar os nomes de campo de cada formulário.
 */
const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];
export type Address = { cep?: string | null; street?: string | null; number?: string | null; complement?: string | null; district?: string | null; city?: string | null; uf?: string | null };
type Names = Record<keyof Address, string>;
const ORDER_NAMES: Names = { cep: "cep", street: "logradouro", number: "numero", complement: "complemento", district: "bairro", city: "cidade", uf: "uf" };
const maskCep = (v: string) => { const d = v.replace(/\D/g, "").slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };

/** `ibgeName`: guarda num campo escondido o código IBGE da cidade que o ViaCEP devolve (a nota fiscal exige). */
export function AddressFields({ initial = {}, names = ORDER_NAMES, idPrefix = "end", ibgeName, initialIbge }: {
  initial?: Address; names?: Names; idPrefix?: string; ibgeName?: string; initialIbge?: string | null;
}) {
  const [ibge, setIbge] = useState(initialIbge ?? "");
  const [a, setA] = useState<Required<{ [K in keyof Address]: string }>>({
    cep: maskCep(initial.cep ?? ""), street: initial.street ?? "", number: initial.number ?? "", complement: initial.complement ?? "",
    district: initial.district ?? "", city: initial.city ?? "", uf: (initial.uf ?? "").toUpperCase(),
  });
  const [status, setStatus] = useState<"" | "buscando" | "ok" | "nao" | "erro">("");
  const last = useRef("");
  const num = useRef<HTMLInputElement>(null);
  const set = (k: keyof Address, v: string) => setA((x) => ({ ...x, [k]: v }));

  async function lookup(cep: string) {
    if (cep.length !== 8 || cep === last.current) return;
    last.current = cep;
    setStatus("buscando");
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(6000) });
      const j = (await r.json()) as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string; ibge?: string };
      if (j.erro) { setStatus("nao"); return; }
      setA((x) => ({ ...x, street: j.logradouro || x.street, district: j.bairro || x.district, city: j.localidade || x.city, uf: j.uf || x.uf }));
      setIbge(j.ibge ?? "");
      setStatus("ok");
      setTimeout(() => num.current?.focus(), 0);
    } catch { setStatus("erro"); }
  }

  const id = (k: string) => `${idPrefix}-${k}`;
  const field = (k: keyof Address, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, ref?: React.Ref<HTMLInputElement>) => (
    <div className="field">
      <label htmlFor={id(k)}>{label}</label>
      <input id={id(k)} name={names[k]} value={a[k]} onChange={(e) => set(k, e.target.value)} ref={ref} {...extra} />
    </div>
  );
  return (
    <div className="address">
      {ibgeName && <input type="hidden" name={ibgeName} value={ibge} />}
      <div className="grid grid-3" style={{ gap: 12 }}>
        <div className="field">
          <label htmlFor={id("cep")}>CEP</label>
          <input id={id("cep")} name={names.cep} value={a.cep} inputMode="numeric" autoComplete="postal-code" placeholder="00000-000"
            onChange={(e) => { const m = maskCep(e.target.value); set("cep", m); void lookup(m.replace(/\D/g, "")); }} aria-describedby={id("cep-st")} />
          <p className="help" id={id("cep-st")} aria-live="polite">
            {status === "buscando" ? "Buscando o endereço…" : status === "ok" ? "Endereço preenchido: confira e coloque o número." : status === "nao" ? "CEP não encontrado: preencha à mão."
              : status === "erro" ? "Não consegui buscar agora: preencha à mão." : "Digite o CEP e o endereço vem sozinho."}</p>
        </div>
        <div className="field" style={{ gridColumn: "span 2" }}>
          <label htmlFor={id("street")}>Rua</label>
          <input id={id("street")} name={names.street} value={a.street} onChange={(e) => set("street", e.target.value)} autoComplete="address-line1" />
        </div>
      </div>
      <div className="grid grid-3" style={{ gap: 12 }}>
        {field("number", "Número", { inputMode: "numeric", placeholder: "s/n se não tiver" }, num)}
        {field("complement", "Complemento", { placeholder: "sala, bloco…" })}
        {field("district", "Bairro")}
      </div>
      <div className="grid grid-3" style={{ gap: 12 }}>
        <div className="field" style={{ gridColumn: "span 2" }}>
          <label htmlFor={id("city")}>Cidade</label>
          <input id={id("city")} name={names.city} value={a.city} onChange={(e) => { set("city", e.target.value); setIbge(""); }} autoComplete="address-level2" />
        </div>
        <div className="field">
          <label htmlFor={id("uf")}>UF</label>
          <select id={id("uf")} name={names.uf} value={a.uf} onChange={(e) => { set("uf", e.target.value); setIbge(""); }}>
            <option value="">—</option>{UFS.map((u) => <option key={u} value={u}>{u}</option>)}</select>
        </div>
      </div>
    </div>
  );
}
