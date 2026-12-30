import Link from "next/link";
import { cancelPrintAction, assembleBoxesAction, finishPrintAction, lossAction, recordPackAction, recordPrintAction, startPrintAction } from "@/app/actions/production";
import { Esteira, loadEsteira } from "@/app/ui/esteira";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatOp, listProductionOrders } from "@/server/modules/production/op";
import { suggestNextTrays } from "@/server/modules/production/plan";
import { FAILURE_REASONS, FINISHING_REASONS, PACKING_REASONS, getParams, productionFormOptions } from "@/server/modules/production/production";
import { requireTenant } from "@/server/web/session";
import { BoxesDialog } from "./boxes-dialog";
import { boxOverview } from "@/server/modules/production/boxes";
import { CancelJobDialog, FigureGrid, FinishDialog, LossDialog, PackDialog, PrintDialog } from "./forms";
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
  const [esteira, opt, params, openOps, boxes] = await Promise.all([loadEsteira(t), productionFormOptions(t), getParams(t), listProductionOrders(t, { open: true }), boxOverview(t)]);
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
  const lossBase = { action: lossAction, options: opt.figures, units: opt.units, stockByUnit: opt.stockByUnit, reasons: FINISHING_REASONS };

  return (
    <>
      <div className="page-head">
        <div><h1>Produção 3D</h1><p>Siga a esteira da esquerda para a direita: imprima, limpe, embale e mande para Envios.</p></div>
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

      {/* ---------------------------------------------------------------- 2 · Acabamento */}
      <section className="card estacao" id="acabamento" style={{ marginTop: 16 }}>
        <div className="card-head"><h2><span className="n">2</span>Acabamento</h2>
          <span className="muted small">{plan.freeFigures} figura(s) prontas para embalar</span></div>
        <p className="muted small" style={{ marginTop: 0 }}>Tirar suporte e limpar. Estragou alguma? {exec ? "Toque na figura e dê baixa: o número já sai do quadro." : ""}</p>
        {plan.figureStock.length === 0 ? <p className="muted">Nenhuma figura no catálogo.</p> : (
          <FigureGrid figures={plan.figureStock.map((f) => ({ id: f.id, name: f.name, short: short(f.name), free: f.free, hasProfile: f.hasProfile }))}
            loss={exec ? lossBase : null} />
        )}
        <div className="row" style={{ gap: 12, marginTop: 12, flexWrap: "wrap" }}>
          {exec && <LossDialog {...lossBase} stage="acabamento" trigger="Perda no acabamento" />}
          {plan.figureStock.some((f) => !f.hasProfile) && <span className="muted small">• = sem ficha técnica</span>}
        </div>
      </section>

      {/* ---------------------------------------------------------------- 3 · Embalar */}
      <section className="card estacao" id="embalar" style={{ marginTop: 16 }}>
        <div className="card-head"><h2><span className="n">3</span>Embalar</h2>
          <span className="muted small">{packsReady} pacote(s) pronto(s)</span></div>
        {tot.packsToMake > 0 && <div className="alert warn" style={{ marginBottom: 12 }}>Os pedidos pagos precisam de mais <b>{tot.packsToMake} pacote(s)</b>
          {plan.freeFigures >= tot.packsToMake ? ": há figuras para embalar agora." : `: há ${plan.freeFigures} figura(s), imprima o resto no passo 1.`}</div>}
        <ul className="fig-grid pack-grid">
          {plan.packStock.map((p) => <li key={p.id} className={p.free === 0 ? "zero" : ""}><span>{p.sku} pronto(s)</span><b>{p.free}</b></li>)}
          {opt.packMaterials.map((m) => <li key={m.id} className={Number(m.onHand) <= 0 ? "zero" : Number(m.onHand) < 20 ? "low" : ""}><span>{m.name}</span><b>{num(m.onHand, 0)}</b></li>)}
        </ul>
        <div className="row" style={{ gap: 12, marginTop: 12, flexWrap: "wrap" }}>
          {exec && opt.packs.length > 0 && <PackDialog {...packProps} qty={tot.packsToMake ? Math.min(tot.packsToMake, plan.freeFigures) || undefined : undefined} />}
          {exec && <BoxesDialog action={assembleBoxesAction} next={boxes.next} orders={boxes.openOrders} />}
          {exec && <LossDialog {...lossBase} stage="embalagem" options={[...opt.packs, ...opt.packMaterials]} reasons={PACKING_REASONS} trigger="Perda na embalagem" />}
          <span className="muted small">Figuras saem do estoque e viram pacotes (com sachê e ficha).</span>
        </div>

        {/* regra decidida pelo Daniel em 07/12/2026 (doc do projeto "regra-caixa-15") */}
        <details className="box-rule" open>
          <summary><b>Regra da caixa de 15</b> <span className="muted small">· caixas para lojista, PDV, consignado e faturado · próxima caixa: <b>nº {boxes.next}</b></span></summary>
          <div className="table-wrap" style={{ marginTop: 8 }}><table>
            <thead><tr><th>Caixa</th><th>Quando</th><th>Comuns</th><th>Incomuns</th><th>Raros</th><th>Mítico</th><th>Reluzente</th></tr></thead>
            <tbody>
              <tr><td><b>Padrão</b></td><td>todas as outras</td><td>9</td><td>4</td><td>2</td><td>–</td><td>–</td></tr>
              <tr><td><b>Mítica</b></td><td>a cada 6 caixas (nº 6, 12, 18…)</td><td>8</td><td>4</td><td>2</td><td>1</td><td>–</td></tr>
              <tr><td><b>Reluzente</b></td><td>a cada 50 caixas (nº 50, 100, 150…)</td><td>7</td><td>4</td><td>2</td><td>1</td><td>1</td></tr>
            </tbody>
          </table></div>
          <ul className="small box-rule-list">
            <li><b>4 Incomuns = um de cada:</b> Pedro, Paulo, Leão e Baleia de Jonas.</li>
            <li><b>2 Raros diferentes</b>, em rodízio entre Noé, Abraão, Moisés e Maria.</li>
            <li><b>Comuns:</b> Davi, Daniel, Ester, Salomão, Sansão e Jonas, no máximo 2 de cada por caixa, em rodízio.</li>
            <li><b>Contagem das caixas contínua</b>, somando todos os clientes (não recomeça a cada pedido). Múltiplo de 6 e de 50 ao mesmo tempo vale a Reluzente, que já tem o Mítico.</li>
            <li><b>Reluzente:</b> só Raros e o Mítico; é a 15ª peça, a mais. Enquanto não existir, a caixa nº 50 sai como Mítica.</li>
            <li>Pacotes embaralhados dentro da caixa; o tipo da caixa não aparece por fora.</li>
          </ul>
          {boxes.recent.length > 0 && <p className="small" style={{ margin: "6px 0 0" }}>Últimas montagens: {boxes.recent.slice(0, 5).map((b, i) => (
            <span key={b.id}>{i ? " · " : ""}<Link href={`/app/producao/caixas/${b.id}`}>nº {b.firstNo}{b.boxCount > 1 ? `–${b.firstNo + b.boxCount - 1}` : ""}{b.customerName ? ` (${b.customerName})` : ""}</Link></span>))}</p>}
        </details>
      </section>

      {/* ---------------------------------------------------------------- → Envios */}
      <section className="card" style={{ marginTop: 16 }}>
        <div className="row" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div><h2 style={{ margin: 0 }}>4 a 7 · Envios</h2>
            <p className="muted small" style={{ margin: "4px 0 0" }}>Pacotes prontos seguem para separar, etiquetar e postar{toShip !== null ? `: ${toShip} pedido(s) esperando separação.` : "."}</p></div>
          <Link className="btn btn-primary" href="/app/envios">Ir para Envios →</Link>
        </div>
      </section>
    </>
  );
}
