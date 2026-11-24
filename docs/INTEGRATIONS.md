# Integrações (catálogo e contrato)

Nenhum conector está implementado ainda (Etapa 3). Este documento fixa o contrato que todos seguirão e a ordem de prioridade da operação real.

## Contrato de todo conector
Provedor · escopos · autenticação · recursos suportados · eventos · limites de API · estratégia de sincronização · mapeamento de entidades · erros e retentativas (backoff, fila de falhas definitivas) · idempotência · monitoramento · reconciliação periódica · requisitos de homologação · limitações conhecidas.

Regras: adaptador converte dados externos em entidades internas; IDs externos guardados em mapeamento próprio; webhooks armazenados antes de processar, deduplicados e processados de forma assíncrona; nunca assumir entrega única nem ordem; credenciais só em variáveis/armazenamento seguro.

## Prioridade
| # | Conector | Por quê | Dependências externas |
|---|---|---|---|
| 1 | **Checkout próprio Guardiões** (Netlify Functions + Blobs) | Já vende desde 20/10/2026; pedidos GP-XXXXX com `mp_status`, kit, lote, plaquinha Fundador | Leitura dos Blobs (token Netlify) ou envio de evento do `mp-webhook` para o ERP |
| 2 | **Mercado Pago** | Pagamentos, tarifas, valor líquido (`net_received_amount`), estornos, chargebacks, liquidação | Access token da conta do CNPJ; segredo de webhook |
| 3 | **Melhor Envio** | Cotação, etiqueta, rastreio (hoje via CSV do painel) | App/token Melhor Envio |
| 4 | Nuvemshop | Loja Tutty & Jope | App Nuvemshop aprovado |
| 5 | WhatsApp Business Platform | Avisos de pedido/rastreio com consentimento | Conta Meta verificada, modelos aprovados |
| 6 | Meta Ads | Custo de anúncio por pedido (UTM) | Acesso à conta de anúncios |
| 7 | Mercado Livre, Shopee, Amazon | Expansão de canais | Apps aprovados em cada plataforma |
| 8 | Contabilidade (exportação) | Fechamento com o contador | Formato combinado com o escritório |

Antes de implementar cada um: conferir a documentação oficial atual do fornecedor. Nenhum endpoint será inventado.

