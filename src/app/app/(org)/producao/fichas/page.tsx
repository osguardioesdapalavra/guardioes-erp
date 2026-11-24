import Link from "next/link";
import { createPrinterAction, saveParamsAction, saveProfileAction, updatePrinterAction } from "@/app/actions/production";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatCost, unitCostLabel } from "@/server/lib/cost";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { listPrinters, listProfiles, productionFormOptions } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Impressoras e fichas técnicas" };
const num = (v: string | number, d = 3) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: d });

function PrinterFields({ p, units }: { p?: { name: string; model: string | null; unitId: string; purchasePrice: string; lifeHours: number; powerWatts: number; maintenancePerHour: string; notes: string | null }; units: { id: string; name: string }[] }) {
  return <>
    <div className="grid grid-2">
      <Field name="name" label="Nome" defaultValue={p?.name} required placeholder="A1 #1" />
      <Field name="model" label="Modelo" defaultValue={p?.model ?? ""} placeholder="Bambu Lab A1" />
    </div>
    <div className="grid grid-2">
      <Field name="purchasePrice" label="Preço pago (R$)" inputMode="decimal" defaultValue={p ? num(p.purchasePrice, 2) : ""} required />
      <Field name="lifeHours" label="Vida útil (horas)" inputMode="numeric" defaultValue={p?.lifeHours ?? 3000} required help="A amortização entra só aqui, nunca como despesa fixa." />
    </div>
    <div className="grid grid-3">
      <Field name="powerWatts" label="Consumo (W)" inputMode="numeric" defaultValue={p?.powerWatts ?? 200} />
      <Field name="maintenancePerHour" label="Manutenção (R$/h)" inputMode="decimal" defaultValue={p ? num(p.maintenancePerHour, 6) : "0"} />
      <div className="field"><label htmlFor={`u-${p?.name ?? "novo"}`}>Unidade</label>
        <select id={`u-${p?.name ?? "novo"}`} name="unitId" defaultValue={p?.unitId}>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
    </div>
    <Field name="notes" label="Observações" defaultValue={p?.notes ?? ""} />
  </>;
}

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const [{ params, printers }, profiles, opt] = await Promise.all([listPrinters(t), listProfiles(t), productionFormOptions(t)]);
  const plan = can(t, "production.plan");
  const withProfile = new Set(profiles.map((p) => p.itemId));
  return (
    <>
      <div className="crumbs"><Link href="/app/producao">Produção 3D</Link> / Impressoras e fichas técnicas</div>
      <div className="page-head"><div><h1>Impressoras e fichas técnicas</h1>
        <p>O custo de cada Guardião nasce aqui: gramas × custo do filamento + horas × custo da impressora, dividido pelas peças boas.</p></div></div>

      <div className="grid grid-2">
        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>Impressoras</h2></div>
          {printers.length === 0 ? <p className="muted">Nenhuma impressora ainda.</p> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Impressora</th><th>Amortização</th><th>Energia</th><th>Custo/hora</th><th>Horas usadas</th></tr></thead>
              <tbody>{printers.map((p) => (
                <tr key={p.id}>
                  <td>{plan ? <details><summary><b>{p.name}</b><span className="sub">{p.model ?? ""} · {p.unitName}</span></summary>
                    <ActionForm action={updatePrinterAction}><input type="hidden" name="id" value={p.id} /><PrinterFields p={p} units={opt.units} /><div><Submit>Salvar</Submit></div></ActionForm>
                  </details> : <><b>{p.name}</b><span className="sub">{p.model}</span></>}</td>
                  <td className="money">{formatCost(p.cost.amortization, 4)}<span className="sub">{formatBRL(parseMoney(p.purchasePrice))} ÷ {num(p.lifeHours, 0)} h</span></td>
                  <td className="money">{formatCost(p.cost.energy, 4)}<span className="sub">{p.powerWatts} W</span></td>
                  <td className="money"><b>{formatCost(p.cost.total, 4)}</b></td>
                  <td>{num(p.usedHours, 1)} h</td>
                </tr>))}</tbody>
            </table></div>
          )}
          {plan && <details style={{ marginTop: 12 }}><summary className="btn btn-ghost btn-sm">+ Nova impressora</summary>
            <ActionForm action={createPrinterAction} resetOnOk><PrinterFields units={opt.units} /><div><Submit>Cadastrar impressora</Submit></div></ActionForm></details>}
        </section>

        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>Parâmetros da fábrica</h2></div>
          {plan ? (
            <ActionForm action={saveParamsAction}>
              <div className="grid grid-2">
                <Field name="energyKwhPrice" label="Energia (R$ por kWh)" inputMode="decimal" defaultValue={num(params.energyKwhPrice, 6)} help="Está na conta de luz: valor total ÷ kWh." />
                <Field name="laborHourCost" label="Mão de obra (R$ por hora)" inputMode="decimal" defaultValue={num(params.laborHourCost, 2)} help="Usado na embalagem. 0 = não conta." />
              </div>
              <div><Submit>Salvar</Submit></div>
            </ActionForm>
          ) : <p>Energia {formatCost(params.energyKwhPrice, 4)}/kWh · mão de obra {formatBRL(parseMoney(params.laborHourCost))}/h</p>}
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Fichas técnicas</h2><span className="muted small">{profiles.length} de {opt.printable.length} peças com ficha</span></div>
        {profiles.length === 0 ? <p className="muted">Nenhuma ficha ainda. Comece pela bandeja de um Guardião.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Peça</th><th>Bandeja</th><th>Por peça</th><th>Costumam sair boas</th><th>Filamento</th><th>Máquina</th><th>Custo por peça boa</th></tr></thead>
            <tbody>{profiles.map((p) => (
              <tr key={p.itemId}>
                <td><b>{p.sku}</b><span className="sub">{p.name}</span></td>
                <td>{p.unitsPerTray} peças · {num(p.trayHours, 1)} h · {num(p.trayGrams, 0)} g</td>
                <td>{num(p.gramsPerPiece, 1)} g · {p.minutesPerPiece} min</td>
                <td>{p.usualGood ?? p.unitsPerTray}{p.usualGood && p.usualGood < p.unitsPerTray && <span className="sub">{p.unitsPerTray - p.usualGood} costumam falhar</span>}</td>
                <td className="money">{p.estimate ? formatBRL(p.estimate.filament) : "—"}<span className="sub">{p.filamentSku ?? "sem filamento"}{p.gramCost ? ` · ${unitCostLabel(p.gramCost, "g")}` : ""}</span></td>
                <td className="money">{p.estimate ? formatBRL(p.estimate.machine) : "—"}<span className="sub">{p.printerName ?? "sem impressora"}</span></td>
                <td className="money"><b>{p.estimate?.unit ? unitCostLabel((Number(p.estimate.unit) / 1e6).toFixed(6), "un") : "—"}</b>
                  {!p.estimate && <span className="sub">falta custo do filamento ou impressora</span>}</td>
              </tr>))}</tbody>
          </table></div>
        )}
        {plan && <details style={{ marginTop: 12 }} open={profiles.length === 0}><summary className="btn btn-ghost btn-sm">+ Ficha técnica (ou atualizar uma)</summary>
          <ActionForm action={saveProfileAction} resetOnOk>
            <div className="grid grid-3">
              <div className="field"><label htmlFor="fp-item">Peça</label>
                <select id="fp-item" name="itemId">{opt.printable.map((i) => <option key={i.id} value={i.id}>{i.sku}{withProfile.has(i.id) ? " (atualizar)" : ""}</option>)}</select></div>
              <div className="field"><label htmlFor="fp-fil">Filamento padrão</label>
                <select id="fp-fil" name="filamentItemId"><option value="">—</option>{opt.filaments.map((i) => <option key={i.id} value={i.id}>{i.sku}</option>)}</select></div>
              <div className="field"><label htmlFor="fp-pr">Impressora padrão</label>
                <select id="fp-pr" name="printerId"><option value="">—</option>{opt.printers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
            </div>
            <div className="grid grid-4">
              <Field name="unitsPerTray" label="Peças na bandeja" inputMode="numeric" required placeholder="42" />
              <Field name="trayHours" label="Horas da bandeja" inputMode="decimal" required placeholder="49" />
              <Field name="trayGrams" label="Gramas da bandeja" inputMode="decimal" required placeholder="470" />
              <Field name="usualGood" label="Costumam sair boas" inputMode="numeric" placeholder="38" help="Só para a estimativa." />
            </div>
            <div><Submit>Salvar ficha</Submit></div>
          </ActionForm></details>}
      </section>
    </>
  );
}

