# 0007 · Financeiro e consignado

Data: 18/11/2026 · Pedido do Daniel: "tudo isso precisa gerar caixa, seja recebido ou a receber".

## Decisão

- **Lançamentos nascem das operações, não de digitação.** Cada pedido não cancelado com pagamento ou vencimento gera um a receber; cada compra lançada gera um a pagar. A sincronização (`syncFromOperations`) é idempotente e roda ao abrir o financeiro e o painel. Um índice único parcial garante no máximo um lançamento vivo por pedido e por compra.
- **Bruto, tarifa e líquido.** `amount` é o bruto; `fee` é a tarifa. Mercado Livre e Mercado Pago entram com a tarifa do `price_detail` e com vencimento na data de liberação (ML 13 dias; Shopee e TikTok 15; site 0, ajustáveis no código até virar cadastro de canal). Na baixa, informar o valor que entrou recalcula a tarifa.
- **Venda direta paga** entra liquidada na conta do meio de pagamento. **Venda a prazo** (entregue sem pagamento) exige `payment_due_on`; dar baixa marca o pedido como pago.
- **Contas** (Mercado Pago, Mercado Livre, Banco, Dinheiro são criadas sozinhas). Saldo = saldo inicial + baixas.
- **Consignado**: cada ponto tem uma unidade de estoque própria (`consignacao`). O estoque lá continua seu. Remessa e recolhimento são transferências. No acerto, vendido = estava − contado, e vira pedido do canal `ponto_venda` (entregue) pelo preço negociado do ponto, com a receber no prazo do ponto ou pago na hora. A tabela de atacado (30 un R$ 29,90 · 60 un R$ 27,90 · 100+ R$ 24,90) só sugere.
- As unidades de consignado não aparecem nos formulários de pedido, produção e compra nem nas importações; aparecem no Estoque.

## Ainda não

DRE/resultado do mês, conciliação com extrato, cadastro de canais com tarifas, devolução de pedido com estoque já baixado.

