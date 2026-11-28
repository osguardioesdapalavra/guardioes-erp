import Link from "next/link";
import { notFound } from "next/navigation";
import { opStatusAction, recordPrintAction, startPrintAction } from "@/app/actions/production";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { PrintButton } from "@/app/ui/print-button";
import { can } from "@/server/modules/access/context";
import { ddmm } from "@/server/lib/dates";
import { DomainError } from "@/server/lib/errors";
import { formatOp, getProductionOrder, OP_STATUS } from "@/server/modules/production/op";
import { productionFormOptions } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { PrintDialog } from "../../forms";
import { todayIn } from "@/server/lib/dates";

export const metadata = { title: "Ordem de produção" };
const num = (v: number, d = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: d });
const g = (v: number) => (v >= 1000 ? `${num(v / 1000, 2)} kg` : `${num(v, 1)} g`);
const hm = (h: number) => { const t = Math.round(h * 60); const d = Math.floor(t / 1440), r = t % 1440; return `${d ? `${d}d ` : ""}${Math.floor(r / 60)}h${String(r % 60).padStart(2, "0")}`; };
const TONE: Record<string, string> = { aberta: "info", em_producao: "warn", concluida: "ok", cancelada: "danger" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let o;
  try { o = await getProductionOrder(t, id); } catch (e) { if (e instanceof DomainError && e.code === "not_found") notFound(); throw e; }
  const { op, colors, done, remaining, jobs } = o;
  const s = op.snapshot;
  const opt = can(t, "production.execute") ? await productionFormOptions(t) : null;
  const active = op.status === "aberta" || op.status === "em_producao";
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  const short = colors.filter((c) => c.missing > 0);
  return (
    <>
      <div className="crumbs no-print"><Link href="/app/producao">Produção</Link> / {formatOp(op.number)}</div>
      <div className="page-head">
        <div>
          <h1>{formatOp(op.number)} · {s.itemName} <span className={`badge ${TONE[op.status]}`}>{OP_STATUS[op.status]}</span></h1>
          <p>Emitida em {fmt.format(op.createdAt)}{op.dueOn && <> · prazo <b>{ddmm(op.dueOn)}</b></>}</p>
        </div>
        <div className="row no-print" style={{ gap: 8, flexWrap: "wrap" }}>
          {opt && active && <PrintDialog action={startPrintAction} mode="start" printable={opt.printable} filaments={opt.filaments} printers={opt.printers} units={opt.units}
            profiles={opt.profiles} today={todayIn(t.timezone)} itemId={op.itemId} opId={op.id} opLabel={formatOp(op.number)} label="Iniciar bandeja desta OP"
            pieces={Math.max(1, Math.min(op.unitsPerTray, op.qtyPlanned - done.good))} />}
          {opt && active && <PrintDialog action={recordPrintAction} printable={opt.printable} filaments={opt.filaments} printers={opt.printers} units={opt.units}
            profiles={opt.profiles} today={todayIn(t.timezone)} itemId={op.itemId} opId={op.id} opLabel={formatOp(op.number)} label="Lançar já terminada" triggerClass="btn btn-ghost" />}
          <PrintButton label="Imprimir OP" />
        </div>
      </div>

      <section className="tiles cols-4" aria-label="Resumo da OP">
        <div className="tile"><div className="label">Bandejas</div><div className="value">{done.trays}</div><div className="hint">{remaining ? `faltam ≈ ${remaining} (pelas boas que faltam)` : "peças completas"}</div></div>
        <div className="tile"><div className="label">Peças pedidas</div><div className="value">{op.qtyPlanned}</div><div className="hint">{op.unitsPerTray} por bandeja{s.usualGood && s.usualGood < op.unitsPerTray ? ` · ${s.usualGood} costumam sair boas` : ""}</div></div>
        <div className={`tile ${done.good ? "ok" : ""}`}><div className="label">Peças boas</div><div className="value">{done.good}</div><div className="hint">{done.planned ? `de ${done.planned} impressas` : "nenhuma bandeja ainda"}</div></div>
        <div className="tile"><div className="label">Tempo de máquina</div><div className="value sm">{hm(Number(s.trayHours) * op.trays)}</div><div className="hint">{hm(Number(s.trayHours))} por bandeja · {s.printerName ?? "impressora da ficha"}</div></div>
      </section>

      <section className="card op-sheet" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Carregar na máquina</h2><span className="muted small">{s.printerName ?? ""} · AMS na ordem do fatiador</span></div>
        {colors.length === 0 ? <div className="alert warn">A ficha deste item não tem filamentos. Atualize em <Link href="/app/producao/fichas">Produção › Cadastros</Link> e emita uma nova OP.</div> : (
          <div className="table-wrap"><table className="ams">
            <thead><tr><th>Cor</th><th>Filamento</th><th className="num">Por bandeja</th><th className="num">Total da OP</th><th className="num">Em estoque</th><th className="no-print"></th></tr></thead>
            <tbody>{colors.map((c) => (
              <tr key={c.slot}>
                <td><span className="slot-big">{c.slot}</span></td>
                <td><b className={c.useAlt ? "struck" : ""}>{c.name}</b>{c.color && <span className="sub">{c.color}</span>}
                  {c.alt && <span className={`sub ${c.useAlt ? "use-alt" : ""}`}>{c.useAlt ? "USAR OPÇÃO B: " : "Opção B: "}<b>{c.alt.name}</b>{c.useAlt ? ` (estoque ${g(c.altFree)})` : ""}</span>}</td>
                <td className="num"><b>{g(c.perTray)}</b></td>
                <td className="num">{g(c.total)}</td>
                <td className="num">{g(c.free)}</td>
                <td className="no-print">{c.missing > 0 ? <span className="badge danger">falta {g(c.missing)}</span> : c.useAlt ? <span className="badge warn">usar B</span> : <span className="badge ok">ok</span>}</td>
              </tr>))}</tbody>
            <tfoot><tr><td colSpan={2}><b>Bandeja inteira</b></td><td className="num"><b>{g(Number(s.trayGrams))}</b></td><td className="num">{g(Number(s.trayGrams) * op.trays)}</td><td colSpan={2}></td></tr></tfoot>
          </table></div>
        )}
        {short.length > 0 && active && <div className="alert error no-print" style={{ marginTop: 10 }}>Falta filamento para as {remaining} bandeja(s) restante(s): {short.map((c) => `${c.name} (${g(c.missing)})`).join(", ")}.</div>}
        {(s.notes || op.notes) && <div className="op-notes"><b>Observações</b>{s.notes && <p>{s.notes}</p>}{op.notes && <p>{op.notes}</p>}</div>}
        <div className="op-sign print-only">
          <div>Operador: ____________________________</div><div>Início: ____/____ ____:____</div><div>Fim: ____/____ ____:____</div><div>Boas: ______ de ______</div>
        </div>
      </section>

      <section className="card no-print" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Bandejas desta OP</h2></div>
        {jobs.length === 0 ? <p className="muted">Nenhuma bandeja apontada ainda. Ao terminar cada bandeja, use “Apontar bandeja desta OP”.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>#</th><th>Data</th><th>Boas</th><th>Horas · gramas</th><th>Situação</th></tr></thead>
            <tbody>{jobs.map((j) => (
              <tr key={j.id} className={j.status === "cancelado" ? "archived" : undefined}><td>{j.number}</td><td>{ddmm(j.printedOn)}</td><td>{j.good} de {j.planned}</td>
                <td>{num(Number(j.hours))} h · {num(Number(j.grams), 0)} g</td><td>{j.status === "cancelado" ? <span className="badge danger">cancelada</span> : <span className="badge ok">lançada</span>}</td></tr>))}</tbody>
          </table></div>
        )}
        {can(t, "production.plan") && (
          <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            {active && <ActionForm action={opStatusAction} className="" confirm="Concluir a OP agora (mesmo com bandeja faltando)?">
              <input type="hidden" name="id" value={op.id} /><input type="hidden" name="status" value="concluida" />
              <Submit className="btn btn-ghost btn-sm">Concluir OP</Submit></ActionForm>}
            {active && <ActionForm action={opStatusAction} className="" confirm="Cancelar esta OP? As bandejas já lançadas continuam no estoque.">
              <input type="hidden" name="id" value={op.id} /><input type="hidden" name="status" value="cancelada" />
              <Submit className="btn btn-ghost btn-sm">Cancelar OP</Submit></ActionForm>}
            {!active && <ActionForm action={opStatusAction} className="">
              <input type="hidden" name="id" value={op.id} /><input type="hidden" name="status" value="aberta" />
              <Submit className="btn btn-ghost btn-sm">Reabrir OP</Submit></ActionForm>}
          </div>
        )}
      </section>
    </>
  );
}
