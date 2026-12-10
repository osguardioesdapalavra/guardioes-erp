import Link from "next/link";
import { refreshOrigemAction, testOrigemAction } from "@/app/actions/origem";
import { ActionForm, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { PERSONAGENS } from "@/server/modules/catalog/seed-origem";
import { origemMetrics, packedByGuardian, type OrigemMetrics } from "@/server/modules/insights/origem";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Coleção Origem" };

const NAVY = "#13206b", YELLOW = "#ffc928";
/** ids do site → nome no ERP */
const SITE_IDS: Record<string, string> = { noe: "Noé", abraao: "Abraão", moises: "Moisés", sansao: "Sansão", davi: "Davi", salomao: "Salomão",
  jonas: "Jonas", baleia: "Baleia de Jonas", daniel: "Daniel", leao: "Leão da Cova", ester: "Ester", maria: "Maria", jesus: "Jesus", pedro: "Pedro", paulo: "Paulo" };
const RARITY = Object.fromEntries(PERSONAGENS.map(([, n, r]) => [n, r]));
/** % esperada por Guardião pela regra da caixa de 15 */
const EXPECTED: Record<string, number> = { Comum: 9.8, Incomum: 6.7, Raro: 3.3, "Mítico": 1.2 };
const ORIGINS: Record<string, string> = { ficha: "QR da ficha", caixa: "QR da caixa display", instagram: "Instagram", facebook: "Facebook",
  whatsapp: "WhatsApp", google: "Google", site: "Site", direto: "Direto", outro: "Outro" };
const n = (v: number | undefined | null) => (v ?? 0).toLocaleString("pt-BR");
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const pctTxt = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

export default async function Page({ searchParams }: { searchParams: Promise<{ dias?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const dias = [7, 30, 90].includes(Number((await searchParams).dias)) ? Number((await searchParams).dias) : 30;
  const [r, packed] = await Promise.all([origemMetrics(t, dias), packedByGuardian(t).catch(() => ({} as Record<string, number>))]);
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: t.timezone });
  const d = r.data;
  return (
    <>
      <div className="page-head">
        <div><h1>Coleção Origem</h1>
          <p>Como as famílias usam o portal /origem do site (álbum, fichas com QR, missões e quiz). Só totais: nenhum nome ou e-mail vem do site.</p></div>
        <div className="row" style={{ gap: 8 }}>
          <ActionForm action={refreshOrigemAction} className="row"><input type="hidden" name="dias" value={dias} /><Submit className="btn btn-ghost" pendingText="Atualizando…">Atualizar</Submit></ActionForm>
          {can(t, "integrations.manage") && <ActionForm action={testOrigemAction} className="row"><Submit className="btn btn-ghost" pendingText="Testando…">Testar conexão</Submit></ActionForm>}
        </div>
      </div>
      <nav className="tabs" aria-label="Período" style={{ marginBottom: 12 }}>
        {[7, 30, 90].map((x) => <Link key={x} href={`/app/origem?dias=${x}`} className={dias === x ? "on" : ""}>{x} dias</Link>)}
      </nav>
      {r.error && <div className={`alert ${d ? "warn" : "error"}`} style={{ marginBottom: 12 }}>{r.error}{d && r.fetchedAt && <> Mostrando os números de {fmt.format(r.fetchedAt)}.</>}</div>}
      {!d ? <section className="card"><div className="empty"><h3>Sem números ainda</h3><p>Clique em Atualizar.</p></div></section> : <Panel d={d} packed={packed} />}
      <p className="muted small" style={{ marginTop: 12 }}>
        {d?.notas?.uso ?? "Visitas e origem contam a partir de 10/12/2026."}
        {r.fetchedAt && <> · Números do site de {fmt.format(r.fetchedAt)}{r.fromCache ? " (guardados por até 10 minutos)" : ""}.</>}
      </p>
    </>
  );
}

function Panel({ d, packed }: { d: OrigemMetrics; packed: Record<string, number> }) {
  const c = d.contas, f = d.fichas, b = d.compradores, u = d.uso;
  // funil: cada passagem em % da base certa (compradores → contas; as contas ativas e completas contam sobre todas as famílias com conta,
  // que o site entrega sem separar quem comprou)
  const funnel = [
    { label: "Clientes que compraram", v: b.clientes, base: 0, of: "" },
    { label: "Têm conta no /origem", v: b.comConta, base: b.clientes, of: "dos compradores" },
    { label: "Voltaram (ativas em 30 dias)", v: c.ativos30, base: c.total, of: "das famílias com conta" },
    { label: "Coleção completa (15)", v: c.completas, base: c.total, of: "das famílias com conta" },
  ];
  const fmax = Math.max(1, ...funnel.map((x) => x.v));
  // por semana (segunda a domingo)
  const weeks = new Map<string, { contas: number; fichas: number; visitas: number }>();
  for (const s of d.serie ?? []) {
    const dt = new Date(`${s.dia}T12:00:00Z`); const wd = (dt.getUTCDay() + 6) % 7; dt.setUTCDate(dt.getUTCDate() - wd);
    const k = dt.toISOString().slice(0, 10); const w = weeks.get(k) ?? { contas: 0, fichas: 0, visitas: 0 };
    w.contas += s.novasContas ?? 0; w.fichas += s.missoesContas ?? 0; w.visitas += s.visitas ?? 0; weeks.set(k, w);
  }
  const wk = [...weeks.entries()].sort(([a], [b2]) => a.localeCompare(b2)).slice(-13);
  const wmax = Math.max(1, ...wk.flatMap(([, w]) => [w.contas, w.fichas, w.visitas]));
  const origins = Object.entries(u.origem ?? {}).sort((a, b2) => b2[1] - a[1]);
  if (!origins.some(([k]) => k === "caixa")) origins.push(["caixa", 0]);
  const omax = Math.max(1, ...origins.map(([, v]) => v));
  const totalVisits = origins.reduce((a, [, v]) => a + v, 0);
  // por Guardião: embalados (ERP, Produção › Embalagem) × esperado pela caixa de 15 × marcados pelas famílias no álbum
  const packedTotal = Object.values(packed).reduce((a, v) => a + v, 0);
  const marked = c.porGuardiao ?? {};
  const markedTotal = Object.values(marked).reduce((a, v) => a + v, 0);
  const guards = PERSONAGENS.map(([num, name, rar]) => {
    const id = Object.keys(SITE_IDS).find((k) => SITE_IDS[k] === name) ?? "";
    const sku = Object.keys(packed).find((k) => k.startsWith(`ORI-${num}-`));
    const q = sku ? packed[sku] : 0; const share = pct(q, packedTotal); const exp = EXPECTED[rar];
    return { id: num, name, rar, q, share, exp, diff: exp === undefined ? 0 : share - exp, marked: marked[id] ?? 0 };
  }).sort((a, b2) => b2.q - a.q || b2.marked - a.marked);
  const small = packedTotal < 150;
  return (
    <>
      <section className="fin-kpis" aria-label="Resumo">
        <div className="tile"><div className="label">Famílias cadastradas</div><div className="value sm">{n(c.total)}</div><div className="hint">+{n(c.novas7)} na semana</div></div>
        <div className="tile"><div className="label">Ativas nos últimos 7 dias</div><div className="value sm">{n(c.ativos7)}</div><div className="hint">{pctTxt(pct(c.ativos7, c.total))} das famílias</div></div>
        <div className="tile"><div className="label">Entradas pelo QR da ficha</div><div className="value sm">{n(u.origem?.ficha)}</div><div className="hint">visitas que vieram da ficha do pacotinho</div></div>
        <div className="tile" style={{ background: "#fff6d6", borderColor: YELLOW }}><div className="label" style={{ color: NAVY }}>Compradores com conta</div>
          <div className="value sm" style={{ color: NAVY }}>{pctTxt(b.pct)}</div><div className="hint" style={{ color: NAVY }}>{n(b.comConta)} de {n(b.clientes)} clientes</div></div>
      </section>

      <div className="grid grid-2" style={{ marginTop: 12, alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h2>Funil da experiência</h2></div>
          {funnel.map((x, i) => (
            <div key={x.label} style={{ margin: "8px 0" }}>
              <div className="row" style={{ justifyContent: "space-between" }}><span>{x.label}</span>
                <span><b>{n(x.v)}</b>{i > 0 && <span className="muted small"> · {pctTxt(pct(x.v, x.base))} {x.of}</span>}</span></div>
              <div style={{ height: 10, borderRadius: 5, background: "var(--line)" }}>
                <div style={{ width: `${Math.max(1, (x.v / fmax) * 100)}%`, height: 10, borderRadius: 5, background: i === funnel.length - 1 ? YELLOW : NAVY }} /></div>
            </div>
          ))}
        </section>
        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>Engajamento</h2></div>
          <div className="fin-kpis" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
            <div className="tile"><div className="label">Guardiões por família</div><div className="value sm">{c.mediaGuardioes.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</div></div>
            <div className="tile"><div className="label">Fizeram missão</div><div className="value sm">{pctTxt(pct(c.comMissao, c.total))}</div><div className="hint">{n(c.missoesTotal)} missões</div></div>
            <div className="tile"><div className="label">Quiz</div><div className="value sm">{n(c.quizTotal)}</div><div className="hint">{pctTxt(pct(c.quizCertos, c.quizTotal))} de acerto</div></div>
            <div className="tile"><div className="label">Leram histórias</div><div className="value sm">{pctTxt(pct(c.comHistoria, c.total))}</div><div className="hint">{n(c.comHistoria)} famílias</div></div>
          </div>
        </section>
      </div>

      <section className="card" style={{ marginTop: 12 }}>
        <div className="card-head"><h2>Por semana</h2>
          <span className="small"><Dot c={NAVY} /> Novas contas <Dot c={YELLOW} /> Famílias que fizeram missão <Dot c="#9aa0b8" /> Visitas</span></div>
        {wk.length === 0 ? <p className="muted">Sem dados no período.</p> : (
          <svg viewBox={`0 0 ${Math.max(wk.length, 13) * 64 + 10} 170`} width="100%" style={{ maxHeight: 220 }} role="img" aria-label="Novas contas, fichas e visitas por semana">
            {wk.map(([k, w], i) => {
              const x = 10 + i * 64; const h = (v: number) => (v / wmax) * 120;
              return (
                <g key={k}>
                  {[[w.contas, NAVY], [w.fichas, YELLOW], [w.visitas, "#9aa0b8"]].map(([v, col], j) => (
                    <rect key={j} x={x + j * 16} y={135 - h(v as number)} width={14} height={Math.max(1, h(v as number))} rx={2} fill={col as string}>
                      <title>{`${["Novas contas", "Fizeram missão", "Visitas"][j]}: ${v}`}</title></rect>
                  ))}
                  <text x={x + 23} y={152} fontSize="11" textAnchor="middle" fill="currentColor">{k.slice(8, 10)}/{k.slice(5, 7)}</text>
                </g>
              );
            })}
          </svg>
        )}
      </section>

      <div className="grid grid-2" style={{ marginTop: 12, alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h2>De onde vêm as visitas</h2><span className="muted small">{n(totalVisits)} visitas</span></div>
          {origins.map(([k, v]) => {
            const box = k === "caixa";
            return (
              <div key={k} style={{ margin: "6px 0", padding: box ? "6px 8px" : undefined, borderRadius: 8, background: box ? "#fff6d6" : undefined, border: box ? `1px solid ${YELLOW}` : undefined }}>
                <div className="row" style={{ justifyContent: "space-between" }}><span style={box ? { color: NAVY, fontWeight: 800 } : undefined}>{ORIGINS[k] ?? k}{box && " (lojas)"}</span>
                  <span>{n(v)} <span className="muted small">{pctTxt(pct(v, totalVisits))}</span></span></div>
                <div style={{ height: 8, borderRadius: 4, background: "var(--line)" }}>
                  <div style={{ width: `${Math.max(v ? 1 : 0, (v / omax) * 100)}%`, height: 8, borderRadius: 4, background: box ? YELLOW : NAVY }} /></div>
              </div>
            );
          })}
        </section>
        <section className="card" style={{ marginTop: 0 }}>
          <div className="card-head"><h2>Guardiões que mais saíram</h2><span className="muted small">{n(packedTotal)} embalados · {n(markedTotal)} marcados no álbum</span></div>
          <p className="muted small">Embalados = figuras escolhidas em Produção › Embalagem. Marcados = o que as famílias marcaram no álbum digital.
            {small && " Com menos de 150 embalados, diferença para o esperado costuma ser acaso."}</p>
          <div className="table-wrap"><table>
            <thead><tr><th>Guardião</th><th>Raridade</th><th className="num">Embalados</th><th className="num">%</th><th className="num">Esperado (caixa de 15)</th><th className="num">Marcados no álbum</th></tr></thead>
            <tbody>{guards.map((g) => (
              <tr key={g.id}><td>{g.name}</td><td>{g.rar}</td><td className="num">{n(g.q)}</td><td className="num">{packedTotal ? pctTxt(g.share) : "—"}</td>
                <td className="num">{g.exp === undefined ? "—" : <>{pctTxt(g.exp)} {small || !packedTotal ? null : Math.abs(g.diff) > 3
                  ? <span className={`badge ${g.diff > 0 ? "warn" : "info"}`}>{g.diff > 0 ? "acima" : "abaixo"}</span> : <span className="badge ok">ok</span>}</>}</td>
                <td className="num">{n(g.marked)}</td></tr>
            ))}</tbody>
          </table></div>
        </section>
      </div>
    </>
  );
}

const Dot = ({ c }: { c: string }) => <span aria-hidden style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: c, margin: "0 4px 0 10px" }} />;
