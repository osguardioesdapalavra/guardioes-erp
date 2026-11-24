# 0004 — E-mail com Resend; o ERP é o centro de contatos, consentimento e eventos

**Status:** aceita (20/10/2026)

## Contexto
O sistema vai disparar e-mails transacionais (pedido pago, envio, rastreio, convite, senha), campanhas (lançamentos, lotes, Black Friday, recompra) e alimentar remarketing. A base de contatos, o consentimento (LGPD) e o histórico de compras ficam no ERP.

## Decisão
- **Resend** para transacional e marketing (broadcasts, contatos, segmentos, automações), via API e webhooks assinados.
- Domínios separados: transacional em `mail.osguardioesdapalavra.com.br`, campanhas em `news.osguardioesdapalavra.com.br` (uma reclamação de spam numa campanha não derruba a entrega de "pedido pago"). SPF, DKIM, DMARC e descadastro em um clique.
- **WhatsApp** pela Cloud API oficial da Meta, direto do ERP (não pelo provedor de e-mail).
- **Remarketing** com Meta Pixel + API de Conversões (servidor) e públicos personalizados gerados no ERP só com quem consentiu; Google Ads equivalente.
- Toda mensagem nasce de um evento do ERP (pedido, lote, carrinho abandonado) e fica registrada no histórico do contato.

## Alternativas
- **Brevo**: tudo em um com editor visual em português e SMS, mas WhatsApp só no plano Professional (a partir de US$ 499/mês), API menos alinhada ao nosso stack; segmentação e automação ficariam duplicadas fora do ERP.
- **Amazon SES**: o mais barato em volume, porém sem nada de marketing e com configuração mais trabalhosa.
- **RD Station Marketing**: forte no Brasil para inbound, caro e pensado para ser o CRM, o que conflita com o ERP ser a fonte oficial.

## Consequências
Templates de e-mail em código (React Email) com a identidade da marca. Custo inicial baixo; Pro transacional (US$ 20) quando o volume diário passar de 100 e-mails.

