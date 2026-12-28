import Link from "next/link";
import { cancelPrintAction, finishPrintAction, finishingLossAction, recordPackAction, recordPrintAction, startPrintAction } from "@/app/actions/production";
import { Esteira, loadEsteira } from "@/app/ui/esteira";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatOp, listProductionOrders } from "@/server/modules/production/op";
import { suggestNextTrays } from "@/server/modules/production/plan";
import { FAILURE_REASONS, FINISHING_REASONS, getParams, productionFormOptions } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { CancelJobDialog, FinishDialog, FinishingLossDialog, PackDialog, PrintDialog } from "./forms";
import { ProdTabs } from "./tabs";

export const metadata = { title: "Produção · Esteira" };
const num = (v: string | number, d = 1) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: d });
const kg = (g: number) => (g >= 1000 ? `${num(g / 1000, 2)} kg` : `${num(g, 0)} g`);
const short = (name: string) => name.replace(/^Guardião \d+ · /, "");

/**
 * Esteira da produção: 1 Imprimir (bandeja entra e sai da máquina) → 2 Embalar (figuras viram pacotes) → Envios.
 * Cada ação existe num lugar só; OP nasce sozinha ao iniciar a bandeja (ou vem do plano, em Ordens).
 */
export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "production.read")) return <NoAccess />;
  const [esteira, opt, params, openOps] = await Promise.all([loadEsteira(t), productionFormOptions(t), getParams(t), listProductionOrders(t, { open: true })]);
  const plan = esteira.plan!, running = esteira.running!;
  const exec = can(t, "production.execute"), planP = can(t, "production.plan");
  const printProps = { printable: opt.printable, filaments: opt.filaments, printers: opt.printers, units: opt.units, profiles: opt.profiles, today: plan.today };
  const packProps = { action: recordPackAction, packs: opt.packs, figures: opt.figures, units: opt.units, today: plan.today, laborSet: Number(params.laborHourCost) > 0 };
  const idle = opt.printers.filter((p) => !running.some((r) => r.j.printerId === p.id));
  const printingNow = new Map<string, number>();
  for (const r of running) if (r.j.itemId) printingNow.set(r.j.itemId, (printingNow.get(r.j.itemId) ?? 0) + r.j.planned);
  const ranked = suggestNextTrays(plan, printingNow, 99);
  const suggestions = ranked.slice(0, 3);
  // cada máquina livre ganha a sua sugestão: a melhor peça com ficha nessa máquina, sem repetir entre máquinas
  const perMachine = new Map<string, (typeof ranked)[number]>();
  for (const pr of idle) {
    const taken = new Set([...perMachine.values()].map((x) => x.id));
    const fit = ranked.find((x) => !taken.has(x.id) && opt.profiles.some((p) => p.itemId === x.id && p.printerId === pr.id))
      ?? ranked.find((x) => !taken.has(x.id));
    if (fit) perMachine.set(pr.id, fit);
  }
  const opFor = (itemId: string) => openOps.find(({ op }) => op.itemId === itemId);
  const tot = plan.totals;
  const toBuy = [...plan.materials.filter((x) => x.missing > 0).map((x) => ({ name: x.name, txt: `${num(x.missing, 0)} ${x.unit}` })),
    ...plan.filament.filter((x) => x.missing > 0).map((x) => ({ name: x.name, txt: kg(x.missing) }))];
  const packsReady = plan.packStock.reduce((a, p) => a + p.free, 0);
  const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: t.timezone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const toShip = esteira.q ? esteira.q.toPick.length : null;

  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>Siga a esteira da esquerda para a direita: imprima, embale e mande para Envios.</p></div>
      </div>
      <ProdTabs on="esteira" />
      <Esteira data={esteira} here="producao" />

      {/* ---------------------------------------------------------------- 1 · Imprimir */}
      <section className="card estacao" id="imprimir" style={{ marginTop: 16 }}>
        <div className="card-head"><h2><span className="n">1</span>Imprimir</h2>
          <span className="muted small">{running.length} imprimindo · {idle.length} livre(s)</span></div>

        {plan.orders > 0 && (
          <div className={`alert ${plan.late ? "error" : tot.figuresToPrint ? "warn" : "ok"}`} style={{ marginBottom: 12 }}>
            {plan.orders} pedido(s) pago(s) da pré-venda: {tot.figuresToPrint ? <>faltam <b>{tot.figuresToPrint} figura(s)</b> ({num(tot.hours)} h de máquina{plan.printers ? `, ≈ ${plan.days} dia(s)` : ""}).</> : "as figuras em estoque bastam."}
            {plan.deadline && <> Envio do {plan.deadline.lot} em {plan.deadline.on.split("-").reverse().join("/")}.</>}
            {plan.late && <> No ritmo de {plan.hoursPerDay} h/dia não termina antes do envio.</>}
            {planP && tot.newTrays > 0 && <> <Link href="/app/producao/ordens">Ver o plano e emitir OPs</Link></>}
          </div>
        )}
        {exec && opt.printers.length === 0 && <div className="alert warn" style={{ marginBottom: 12 }}>Cadastre a impressora em <Link href="/app/producao/fichas">Cadastros</Link>.</div>}

        <div className="machines">
          {opt.printers.map((pr) => {
            const r = running.find((x) => x.j.printerId === pr.id);
            if (!r) {
              const top = perMachine.get(pr.id);
              return (
                <div key={pr.id} className="machine idle">
                  <div className="row" style={{ justifyContent: "space-between", gap: 8 }}><b>{pr.name}</b><span className="muted small">livre</span></div>
                  {top && <div className="small">Sugestão: <b>{short(top.name)}</b><span className="muted"> · {top.why}</span></div>}
                  {exec && <PrintDialog {...printProps} action={startPrintAction} mode="start" label="Iniciar impressão"
                    itemId={top?.id} opId={top ? opFor(top.id)?.op.id : undefined} opLabel={top && opFor(top.id) ? formatOp(opFor(top.id)!.op.number) : undefined}
                    triggerClass="btn btn-primary btn-sm" />}
                </div>);
            }
            const start = r.j.startedAt ? new Date(r.j.startedAt) : null;
            const title = r.j.purpose === "teste" ? `Teste · ${r.j.testLabel}` : short(r.name ?? "Peça");
            return (
              <div key={pr.id} className={`machine busy ${r.late ? "late" : ""}`}>
                <div className="row" style={{ justifyContent: "space-between", gap: 8 }}><b>{pr.name}</b>
                  <span className="badge info">#{r.j.number}{r.opNumber ? ` · ${formatOp(r.opNumber)}` : ""}</span></div>
                <div><b>{title}</b> · {r.j.planned} peça(s)</div>
                <progress value={r.pct} max={100} aria-label={`Andamento previsto ${Math.round(r.pct)}%`} />
                <div className="small muted">{start ? `começou ${fmt.format(start)}` : ""}{r.endsAt ? ` · ${r.late ? "previsto para" : "termina"} ${fmt.format(r.endsAt)}` : ""}</div>
                {exec && <div className="row" style={{ gap: 6, marginTop: 6 }}>
                  <FinishDialog action={finishPrintAction} reasons={FAILURE_REASONS} today={plan.today} filaments={opt.filaments}
                    job={{ id: r.j.id, number: r.j.number, title, planned: r.j.planned, plannedHours: String(Number(r.j.plannedHours ?? r.j.hours)),
                      elapsedH: r.elapsedH, plan: r.j.plan?.filaments ?? [{ itemId: r.j.filamentItemId, grams: r.j.grams }] }} />
                  {planP && <details className="row-menu"><summary aria-label={`Mais ações: bandeja ${r.j.number}`}>⋯</summary>
                    <div className="menu-pop"><CancelJobDialog action={cancelPrintAction} id={r.j.id} what={`bandeja #${r.j.number}`}
                      warn="Use se a bandeja nem chegou a imprimir (lançada por engano). Se imprimiu e deu errado, use Finalizar → Falhou tudo." /></div></details>}
                </div>}
              </div>);
          })}
        </div>

        {suggestions.length > 0 && (
          <div className="proximo">
            <h3 className="small muted" style={{ margin: "0 0 8px" }}>Próximas bandejas: {plan.orders ? "primeiro o que os pedidos pedem, depois as figuras mais baixas" : "as figuras mais baixas primeiro, para a caixa surpresa ficar equilibrada"} (empate: ordem da coleção). Ao iniciar, dá para trocar a peça.</h3>
            <ul className="sugestoes">{suggestions.map((s) => {
              const op = opFor(s.id);
              return (
                <li key={s.id}><span><b>{short(s.name)}</b><span className="sub">{s.why}{op ? ` · ${formatOp(op.op.number)} aberta` : ""}</span></span>
                  {exec && idle.length > 0 ? <PrintDialog {...printProps} action={startPrintAction} mode="start" label="Iniciar" itemId={s.id}
                    opId={op?.op.id} opLabel={op ? formatOp(op.op.number) : undefined} triggerClass="btn btn-ghost btn-sm" />
                    : <span className="muted small">{idle.length ? "" : "máquinas ocupadas"}</span>}</li>);
            })}</ul>
          </div>
        )}
        {openOps.length > 0 && (
          <p className="small" style={{ marginTop: 12 }}>OPs abertas: {openOps.map(({ op, done }) => (
            <Link key={op.id} className="op-chip" href={`/app/producao/op/${op.id}`}>{formatOp(op.number)} · {short(op.snapshot.itemName)} {done.good}/{op.qtyPlanned}</Link>))}</p>
        )}
        {tot.noProfile.length > 0 && <div className="alert warn" style={{ marginTop: 12 }}>Sem ficha técnica (não entra na sugestão): {tot.noProfile.join(", ")}. <Link href="/app/producao/fichas">Cadastrar fichas</Link></div>}
        {toBuy.length > 0 && <div className="alert warn" style={{ marginTop: 12 }}>Comprar: {toBuy.map((x) => `${x.name} (${x.txt})`).join(" · ")}.
          {can(t, "purchasing.manage") && <> <Link href="/app/compras/nova">Lançar compra</Link></>}</div>}
        {exec && opt.printers.length > 0 && (
          <div className="secundarias">
            <PrintDialog {...printProps} action={recordPrintAction} label="Lançar bandeja já terminada" triggerClass="btn btn-ghost btn-sm" />
            <PrintDialog {...printProps} action={recordPrintAction} purpose="teste" label="Teste / protótipo" triggerClass="btn btn-ghost btn-sm" />
          </div>
        )}
      </section>

      {/* ---------------------------------------------------------------- 2 · Embalar */}
      <section className="card estacao" id="embalar" style={{ marginTop: 16 }}>
        <div className="card-head"><h2><span className="n">2</span>Embalar</h2>
          <span className="muted small">{plan.freeFigures} figura(s) livres · {packsReady} pacote(s) pronto(s)</span></div>
        {tot.packsToMake > 0 && <div className="alert warn" style={{ marginBottom: 12 }}>Os pedidos pagos precisam de mais <b>{tot.packsToMake} pacote(s)</b>
          {plan.freeFigures >= tot.packsToMake ? ": há figuras para embalar agora." : `: há ${plan.freeFigures} figura(s), imprima o resto no passo 1.`}</div>}
        {plan.figureStock.length === 0 ? <p className="muted">Nenhuma figura no catálogo.</p> : (
          <ul className="fig-grid">{plan.figureStock.map((f) => (
            <li key={f.id} className={f.free === 0 ? "zero" : f.free < 5 ? "low" : ""} title={f.hasProfile ? f.name : `${f.name} · sem ficha técnica`}>
              <span>{short(f.name)}{!f.hasProfile && <i aria-label="sem ficha técnica">•</i>}</span><b>{f.free}</b>
            </li>))}</ul>
        )}
        <div className="row" style={{ gap: 12, marginTop: 12, flexWrap: "wrap" }}>
          {exec && opt.packs.length > 0 && <PackDialog {...packProps} qty={tot.packsToMake ? Math.min(tot.packsToMake, plan.freeFigures) || undefined : undefined} />}
          {exec && <FinishingLossDialog action={finishingLossAction} figures={opt.figures} units={opt.units} stockByUnit={opt.stockByUnit} reasons={FINISHING_REASONS} />}
          <span className="muted small">Figuras saem do estoque e viram pacotes (com sachê e ficha). {plan.packStock.map((p) => `${p.sku}: ${p.free} pronto(s)`).join(" · ")}
            {plan.figureStock.some((f) => !f.hasProfile) && <> · • = sem ficha técnica</>}</span>
        </div>
      </section>

      {/* ---------------------------------------------------------------- → Envios */}
      <section className="card" style={{ marginTop: 16 }}>
        <div className="row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div><h2 style={{ margin: 0 }}>3 a 6 · Envios</h2>
            <p className="muted small" style={{ margin: "4px 0 0" }}>Pacotes prontos seguem para separar, etiquetar e postar{toShip !== null ? `: ${toShip} pedido(s) esperando separação.` : "."}</p></div>
          <Link className="btn btn-primary" href="/app/envios">Ir para Envios →</Link>
        </div>
      </section>
    </>
  );
}
