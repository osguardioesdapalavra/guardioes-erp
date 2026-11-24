# Fábrica 3D: PCP, MRP e MES (planejamento — Etapa 2)

## Realidade da primeira operação
- Bambu Lab A1 + AMS: **no máximo 4 filamentos por peça**. Snapmaker U1 (4 cabeçotes) planejada.
- Capacidade observada: ~20 bonecos/dia e ~50 animais/dia por impressora; mesa cheia de 40 baleias ≈ 42 h.
- Peças ~5 cm em PLA; regras de arquivo: 4 cores, olhos na cor escura aprovada, partes finas ancoradas na base.
- Tiragem por 200 pacotes da Coleção Origem: 20 de cada Comum, 12 de cada Incomum, 7 de cada Raro, 4 Míticos — isso vira **demanda de produção por personagem**, independente do que o cliente "escolhe" (blind bag).
- Lote Fundador: uma plaquinha numerada "Guardião Fundador nº X/200" por pedido (produção vinculada ao pedido).

## Modelo previsto
- **Arquivo 3D** (STL/3MF, versões imutáveis, aprovação) → **Ficha técnica** (versão, material e gramas por cor, tempo, máquina compatível, peças por mesa, critérios de qualidade).
- **Impressora** (estado, horas, custo-hora, materiais/cores suportados, modo de integração: automático, assistido ou manual).
- **Ordem de produção** a partir de pedido ou de plano de tiragem; reserva de filamento e embalagem; nunca troca silenciosa de versão em ordem iniciada.
- **Mesa (lote de impressão)**: agrupamento por máquina, material e cores, com decisão final registrada. Heurística transparente; sem afirmar otimização geométrica.
- **MES no celular**: iniciar, pausar, falha, gramas consumidas, aprovadas/rejeitadas, reimpressão, acabamento, inspeção.
- **Qualidade e manutenção**: defeito × máquina × lote de filamento × versão do arquivo; custo da não qualidade; manutenção preventiva por horas.

## Integração com impressoras
Começa em modo **manual** (apontamento). Integração automática só após verificar a API oficial e a autorização de cada modelo; nenhuma capacidade de equipamento será presumida.

