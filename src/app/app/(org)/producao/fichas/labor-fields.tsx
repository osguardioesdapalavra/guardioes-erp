"use client";

import { useState } from "react";
import { Field } from "@/app/ui/forms";

const num = (v: string) => Number(v.replace(/\./g, "").replace(",", ".")) || 0;
const br = (v: number, d = 2) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });

/**
 * Hora de mão de obra a partir do salário: salário × (1 + encargos) ÷ horas trabalhadas.
 * Encargos padrão (36,4%): 13º (8,33%) e férias + 1/3 (11,11%) sobre o salário, e sobre essa soma
 * FGTS 8%, INSS patronal 3% (MEI) e provisão da multa de 40% do FGTS (3,2%).
 */
export function LaborFields({ salary, charges, hours, hourCost, clean, pack }: {
  salary: string; charges: string; hours: string; hourCost: string; clean: string; pack: string;
}) {
  const [s, setS] = useState(salary);
  const [c, setC] = useState(charges);
  const [h, setH] = useState(hours);
  const [cl, setCl] = useState(clean);
  const [pk, setPk] = useState(pack);
  const monthly = num(s) * (1 + num(c) / 100);
  // mesmo arredondamento do servidor (centavos, sem o erro do ponto flutuante)
  const perHour = num(h) > 0 ? Math.round(Number(((monthly / num(h)) * 100).toPrecision(12))) / 100 : 0;
  const perMin = perHour / 60;
  const mins = num(cl) + num(pk);
  return (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: "4px 0 12px" }}>
      <legend style={{ fontWeight: 700, marginBottom: 6 }}>Mão de obra</legend>
      <div className="grid grid-3">
        <Field name="laborSalary" label="Salário do funcionário (R$/mês)" inputMode="decimal" value={s} onChange={(e) => setS(e.target.value)}
          help="Bruto, como na carteira. Vazio = informar a hora direto." />
        <Field name="laborChargesPct" label="Encargos e provisões (%)" inputMode="decimal" value={c} onChange={(e) => setC(e.target.value)}
          help="13º, férias + 1/3, FGTS, INSS patronal e multa do FGTS. Confira com o contador." />
        <Field name="laborHoursMonth" label="Horas trabalhadas por mês" inputMode="decimal" value={h} onChange={(e) => setH(e.target.value)}
          help="8 h × 22 dias = 176 h." />
      </div>
      {num(s) > 0 ? (
        <p className="small" style={{ margin: "0 0 10px" }}>Custo do funcionário: <b>R$ {br(monthly)}/mês</b> → <b>R$ {br(perHour)}/hora</b> (R$ {br(perMin, 3)} por minuto).</p>
      ) : (
        <div className="grid grid-3"><Field name="laborHourCost" label="Mão de obra (R$ por hora)" inputMode="decimal" defaultValue={hourCost} help="Sem salário: a hora que vale. 0 = não conta." /></div>
      )}
      <div className="grid grid-3">
        <Field name="cleanMinutes" label="Limpeza por figura (min)" inputMode="decimal" value={cl} onChange={(e) => setCl(e.target.value)} help="Tirar suporte e acabamento, em média." />
        <Field name="packMinutes" label="Embalagem por pacote (min)" inputMode="decimal" value={pk} onChange={(e) => setPk(e.target.value)} help="Ensacar, ficha, selar." />
        <div className="field"><span className="label-like">Por pacote</span>
          <p style={{ margin: "6px 0 0" }}><b>{br(mins, 1)} min = R$ {br(perMin * mins || (num(hourCost) / 60) * mins)}</b></p></div>
      </div>
    </fieldset>
  );
}
