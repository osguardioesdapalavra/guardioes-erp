/**
 * Modelos de WhatsApp do Embaixador da Palavra (texto do Daniel, 05/12/2026), flexionados pelo gênero.
 * *negrito* do WhatsApp. Puro (sem servidor): a tela preenche o link do painel, que o ERP não guarda (vem do admin do site).
 * Regras que não somem com o tom: #publi em mensagem que fala de postagem; falar com os pais; não prometer personagem.
 */
export type EnvoyMsgData = {
  name: string; gender: string; number: number | null; coupon: string | null; discountPct: string; commissionPct: string;
  tracking: string | null;
  month: { label: string; orders: number; packs: number; released: string } | null;     // resumo do mês para o dia 10
  paid: { amount: string; month: string } | null;                                         // último Pix feito
  content: { kind: string; date: string; value: string } | null;                          // último conteúdo combinado
};
export type EnvoyMsg = { key: string; title: string; text: string; hint?: string };

const SITE = "https://osguardioesdapalavra.com.br";
const pct = (v: string) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 });

export function envoyMessages(d: EnvoyMsgData, link: string): EnvoyMsg[] {
  const a = d.gender === "a";
  const T = a ? "Embaixadora" : "Embaixador";
  const first = d.name.trim().split(/\s+/)[0] ?? d.name;
  const nro = d.number ? String(d.number).padStart(2, "0") : "__";
  const cupom = d.coupon ?? "SEUCUPOM";
  const painel = link.trim() || `${SITE}/embaixador/#COLE-O-LINK-DO-ADMIN`;
  const out: EnvoyMsg[] = [];

  out.push({ key: "convocacao", title: "Convocação", hint: "ao convocar", text: [
    `Olá, ${first}! 👑`, "",
    `É com muita alegria que te convido para ser ${a ? "a" : "o"} *${T} da Palavra nº ${nro}* dos Guardiões da Palavra.`, "",
    "\"Somos embaixadores de Cristo.\" 2 Coríntios 5:20", "",
    "Sua missão: levar as grandes histórias da Bíblia para mais famílias, de um jeito lúdico e cheio de propósito. 📖✨", "",
    `🎟️ *Seu cupom de ${T}:* ${cupom}`,
    `As famílias que você alcançar ganham ${pct(d.discountPct)}% de desconto, e você recebe ${pct(d.commissionPct)}% de comissão em cada venda (sobre o produto, sem o frete).`, "",
    "🔗 *Link para compartilhar* (o cupom já entra sozinho):", `${SITE}/?cupom=${cupom}#kits`, "",
    `📊 *Seu Painel de ${T}* (é só seu, não compartilhe):`, painel, "",
    "Só não esqueça de marcar *#publi* nos posts: transparência também é testemunho. 😉", "",
    "E fica de olho: a sua *Arca do Embaixador* está sendo preparada com muito carinho. 📦", "",
    `Seja ${a ? "muito bem-vinda" : "muito bem-vindo"} à missão!`, "Daniel · Guardiões da Palavra",
  ].join("\n") });

  out.push({ key: "arca", title: "Arca enviada", hint: d.tracking ? "com o rastreio da Arca" : "preencha o rastreio na Arca", text: [
    `${first}, a sua *Arca do Embaixador* acabou de sair daqui! 📦👑`,
    `Rastreio: ${d.tracking ?? "(código de rastreio)"}`,
    "Quando ela chegar, abra com calma (se puder, grave esse momento). Dentro tem tudo para começar a sua missão. Lembre do *#publi* se for postar. 😉",
  ].join("\n") });

  out.push({ key: "primeira", title: "Primeira venda", hint: "quando entrar a 1ª venda com o cupom", text:
    `🎉 ${first}, a sua missão já deu o primeiro fruto! Uma família acabou de garantir seus Guardiões com o cupom *${cupom}*. Obrigado por levar a Palavra adiante! 🙌` });

  const m = d.month;
  out.push({ key: "resumo", title: "Resumo do mês", hint: m ? `liberado para o dia 10` : "sem valor liberado agora", text: [
    `Olá, ${T} ${first}! 👑`,
    `Frutos da missão em ${m?.label ?? "(mês)"}: *${m?.orders ?? 0} vendas*, *${m?.packs ?? 0} pacotinhos* chegando a novas famílias.`,
    `Valor liberado para o dia 10: *${m?.released ?? "R$ 0,00"}*.`,
    `Acompanhe tudo no seu painel: ${painel}`,
  ].join("\n") });

  out.push({ key: "pago", title: "Pagamento feito", hint: d.paid ? "último Pix" : "nenhum Pix ainda", text:
    `✅ ${first}, o Pix de *${d.paid?.amount ?? "(valor)"}* referente à sua missão de ${d.paid?.month ?? "(mês)"} foi enviado agora. Obrigado por ser ${T} da Palavra! 💛` });

  const c = d.content;
  out.push({ key: "conteudo", title: "Conteúdo combinado", hint: c ? "último conteúdo combinado" : "nenhum conteúdo combinado", text: [
    `${first}, combinado! 📅 *${c?.kind ?? "(tipo)"}* para ${c?.date ?? "(data)"}, no valor de ${c?.value ?? "(valor)"}.`,
    "Lembretes da missão: fale com os pais (nunca peça para a criança comprar), não prometa um personagem específico (é surpresa!) e marque *#publi*.",
  ].join("\n") });

  out.push({ key: "pausa", title: "Missão pausada", text:
    `${first}, por enquanto a sua missão como ${T} fica pausada e o cupom ${cupom} deixa de funcionar. Obrigado por tudo até aqui! Quando quiser conversar sobre voltar, é só chamar. 🙏` });
  return out;
}

/** wa.me com o número do Embaixador (só dígitos; sem DDI vira +55). */
export function waLink(phone: string | null, text: string) {
  const digits = (phone ?? "").replace(/\D/g, "");
  const to = digits ? (digits.length <= 11 ? `55${digits}` : digits) : "";
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}
