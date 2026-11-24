# Modelo financeiro e indicadores (planejamento)

Ainda não implementado (Etapas 1.7 e 4). Fundamentos já prontos: dinheiro em centavos inteiros, arredondamento bancário, divisão exata em parcelas (`src/server/lib/money.ts`, testado).

## Separação obrigatória
Custo industrial ≠ custo comercial ≠ margem de contribuição ≠ resultado gerencial. Faturamento bruto nunca é apresentado como lucro. Projeção nunca aparece como realizado.

## Custo do pacote Guardiões (premissas atuais, a confirmar com dados reais)
| Item | Hoje | Em escala |
|---|---|---|
| Filamento (~20 g a R$ 120/kg) | R$ 2,40 | — |
| Sachê | R$ 4,00 | sachê + panfleto R$ 0,60 |
| Panfleto/ficha | ~R$ 0,50 | (incluído acima) |
| Caixa + enchimento (por **pedido**) | ~R$ 2,50 | R$ 2,00 |

Fonte: `claude/investidor/modelo.js` no Projeto. O motor de custos vai calcular a partir das fichas técnicas (gramas por cor, horas de máquina, perdas reais) em vez de valores fixos.

## Componentes do custo (motor da Etapa 1.7)
Matéria-prima por grama e cor · componentes · embalagem por pacote e por pedido · mão de obra · energia · hora-máquina (depreciação + manutenção) · perdas/reimpressões · taxa de pagamento (Mercado Pago) · frete subsidiado (ex.: frete grátis no kit de 6) · anúncio atribuído · tributos estimados (regime definido pelo contador) · rateio de indiretos.

## Indicadores
Toda métrica terá definição única, fórmula documentada, origem rastreável até o registro e data de atualização. Lista inicial: receita bruta/líquida, margem de contribuição por produto e canal, ticket médio, custo por pacote previsto × realizado, taxa de falha de impressão, ocupação de máquina, caixa disponível e projetado (7/30/60/90 dias, cenários conservador/base/otimista).

A DRE gerencial não substitui as demonstrações contábeis oficiais.

