import Link from "next/link";
import { can, type TenantCtx } from "@/server/modules/access/context";
import { productionPlan, suggestNextTrays } from "@/server/modules/production/plan";
import { listPrinters, runningPrints } from "@/server/modules/production/production";
import { dispatchQueue } from "@/server/modules/sales/dispatch";
import { activeLabels } from "@/server/modules/sales/labels";

/**
 * A esteira do Guardião, igual em Produção e em Envios: imprimir → acabamento → embalar → separar → etiquetar → postar → a caminho.
 * Cada passo mostra o que está parado nele e leva à tela onde se resolve.
 */
type State = "warn" | "ok" | "";
type Step = { n: number; t: string; v: string; s?: string; href: string; state: State };

const short = (name: string) => name.replace(/^Guardião \d+ · /, "");

export async function loadEsteira(t: TenantCtx) {
  const prod = can(t, "production.read"), sales = can(t, "sales.read");
  const [plan, running, printers, q] = await Promise.all([
    prod ? productionPlan(t) : null, prod ? runningPrints(t) : null, prod ? listPrinters(t) : null, sales ? dispatchQueue(t) : null]);
  const labels = q ? await activeLabels(t, q.picked.map((x) => x.o.id)) : new Map();
  return { plan, running, printers: printers?.printers ?? null, q, labels };
}
export type EsteiraData = Awaited<ReturnType<typeof loadEsteira>>;

export function stepsOf({ plan, running, printers, q, labels }: EsteiraData): Step[] {
  const steps: Step[] = [];
  if (plan && running && printers) {
    const idle = Math.max(0, printers.length - running.length);
    const printingNow = new Map<string, number>();
    for (const r of running) if (r.j.itemId) printingNow.set(r.j.itemId, (printingNow.get(r.j.itemId) ?? 0) + r.j.planned);
    const [next] = suggestNextTrays(plan, printingNow, 1);
    steps.push({ n: 1, t: "Imprimir", href: "/app/producao#imprimir", state: idle && next ? "warn" : running.length ? "ok" : "",
      v: running.length ? `${running.length} imprimindo` : printers.length ? "máquinas livres" : "sem impressora",
      s: idle && next ? `${idle} livre(s) · sugestão: ${short(next.name)}` : `${printers.length} máquina(s)` });
    const packs = plan.packStock.reduce((a, p) => a + p.free, 0);
    const need = plan.totals.packsToMake;
    steps.push({ n: 2, t: "Acabamento", href: "/app/producao#acabamento", state: "", v: `${plan.freeFigures} figura(s)`, s: "tirar suporte e limpar" });
    steps.push({ n: 3, t: "Embalar", href: "/app/producao#embalar", state: need > 0 ? "warn" : "",
      v: need > 0 ? `faltam ${need} pacote(s)` : `${packs} pacote(s) pronto(s)`, s: `${plan.freeFigures} figura(s) para embalar` });
  } else {
    steps.push({ n: 1, t: "Imprimir", href: "/app/producao", state: "", v: "—" }, { n: 2, t: "Acabamento", href: "/app/producao", state: "", v: "—" },
      { n: 3, t: "Embalar", href: "/app/producao", state: "", v: "—" });
  }
  if (q) {
    const ready = q.toPick.filter((x) => x.ready).length;
    const withLabel = q.picked.filter((x) => labels.has(x.o.id)).length;
    const toLabel = q.picked.length - withLabel;
    steps.push(
      { n: 4, t: "Separar", href: "/app/envios#separar", state: ready ? "warn" : "", v: `${q.toPick.length} pedido(s)`, s: `${ready} com estoque` },
      { n: 5, t: "Etiquetar", href: toLabel ? "/app/envios/etiquetas" : "/app/envios#postar", state: toLabel ? "warn" : "", v: `${toLabel} sem etiqueta`, s: `${withLabel} com etiqueta` },
      { n: 6, t: "Postar", href: "/app/envios#postar", state: withLabel ? "warn" : "", v: `${withLabel} pronto(s)`, s: "levar à agência" },
      { n: 7, t: "A caminho", href: "/app/envios#caminho", state: "ok", v: `${q.shipped.length} pedido(s)`, s: "rastreio automático" });
  }
  return steps;
}

/** here: os passos desta tela ficam destacados; os outros levam à tela deles. */
export function Esteira({ data, here }: { data: EsteiraData; here: "producao" | "envios" }) {
  const steps = stepsOf(data);
  const mine = (n: number) => (here === "producao" ? n <= 3 : n >= 4);
  return (
    <nav className="trilho esteira" aria-label="Do filamento à casa do cliente">
      {steps.map((st) => {
        const href = mine(st.n) ? `#${st.href.split("#")[1] ?? ""}` : st.href;
        const cls = `trilho-step ${st.state} ${mine(st.n) ? "here" : "away"}`;
        const body = <><span className="n">{st.n}</span><span className="t">{st.t}{!mine(st.n) && <span aria-hidden> →</span>}</span><span className="v">{st.v}</span>{st.s && <span className="s">{st.s}</span>}</>;
        return href.startsWith("#") && href.length > 1
          ? <a key={st.n} className={cls} href={href}>{body}</a>
          : <Link key={st.n} className={cls} href={st.href}>{body}</Link>;
      })}
    </nav>
  );
}
