// Site falso para o e2e: responde como as funções do site (pedidos, parceiros, cupons) com a senha do painel.
import { createServer } from "node:http";

const SENHA = process.env.SITE_PEDIDOS_SENHA || "e2e-senha-123";
const port = Number(process.argv[2] || 3199);
const cliente = { nome: "Cliente E2E", email: "cliente@e2e.test", whatsapp: "47999990000" };
const endereco = { cep: "89250-000", rua: "Rua A", numero: "10", bairro: "Centro", cidade: "Jaraguá do Sul", uf: "SC" };
const pedido = (id, data, kit = "k3") => ({
  id, kit, modo: "producao", status: "pago", mp_status: "approved", precoTabela: 109.7, preco: 109.7, freteTabela: 19.9, freteBase: 19.9, frete: 19.9,
  cupom: { codigo: "ANA10", rotulo: "10%", descProduto: 10.97, descFrete: 0, parceiro: "pe2e" }, total: 118.63, lote: 2, loteNome: "Lote 2",
  cliente, endereco, pagamento: { id: 9, metodo: "pix", tipo: "bank_transfer", parcelas: 1, valor: 118.63, liquido: 117.46, data }, criado: data,
});
const dados = {
  pedidos: { modo: "producao", pedidos: [pedido("GP-E2E01", "2026-10-05T12:00:00-03:00"), pedido("GP-E2E02", "2026-10-06T12:00:00-03:00"),
    pedido("GP-E2E03", "2026-10-07T12:00:00-03:00")], kits: { k1: { frete: 19.9 }, k3: { frete: 19.9 }, k6: { frete: 0 } } },
  parceiros: { regras: {}, lista: [{ id: "pe2e", nome: "Ana Ferreira", instagram: "anaferreira", numero: 3, genero: "a", whatsapp: "47988887777", pix: "maria@pix.e2e", cidade: "Itajaí", modelo: "ambos",
    descontoPct: 10, comissaoPct: 10, cupom: "ANA10", cuponsAntigos: [], ativo: true, token: "f".repeat(48),
    eventos: [{ id: "ev1", tipo: "reel", data: "2026-10-03", valor: 100, status: "entregue", entregueEm: "2026-10-04T12:00:00Z", link: "https://instagram.com/p/e2e" }],
    pagamentos: [] }] },
  cupons: { cupons: [{ codigo: "ANA10", tipo: "porcentagem", valor: 10, combina: false, parceiro: "pe2e", ativo: true }] },
};
createServer((req, res) => {
  const fn = (req.url || "").split("?")[0].split("/").pop();
  if (req.headers["x-senha"] !== SENHA) { res.writeHead(401); return res.end("{}"); }
  if (!dados[fn]) { res.writeHead(404); return res.end("{}"); }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(dados[fn]));
}).listen(port, () => console.log(`site falso em ${port}`));
