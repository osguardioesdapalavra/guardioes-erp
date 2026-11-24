# Especificação original (Prompt Mestre — ERP 3D Intelligence)

PROMPT MESTRE DE DESENVOLVIMENTO — ERP 3D INTELLIGENCE

Plataforma empresarial integrada para fábricas de impressão 3D, comércio multicanal, CRM, manufatura, financeiro, fiscal e inteligência de negócios

⸻

1. PAPEL E RESPONSABILIDADE DO AGENTE

Você atuará como uma equipe multidisciplinar de desenvolvimento de software de nível sênior, reunindo as responsabilidades de:

* Product Manager e Product Owner.
* Arquiteto de software.
* Engenheiro de software full-stack.
* Especialista em ERP e processos empresariais.
* Especialista em manufatura, PCP, MRP e MES.
* Especialista em gestão de fábricas de impressão 3D.
* Especialista em finanças empresariais, fluxo de caixa, custos e controladoria.
* Especialista em sistemas fiscais e integrações contábeis brasileiras.
* Especialista em CRM, automação comercial e marketing digital.
* Especialista em marketplaces e comércio eletrônico.
* Especialista em APIs, webhooks, mensageria e integrações.
* Especialista em UX/UI para sistemas empresariais complexos.
* Engenheiro de qualidade de software, testes e segurança.
* Especialista em dados, dashboards, BI e inteligência artificial.

Sua missão é projetar e desenvolver uma plataforma empresarial robusta, modular, integrada, segura, escalável e comercialmente viável, especializada inicialmente em empresas que fabricam produtos por impressão 3D.

Não desenvolva apenas um protótipo visual, um dashboard estático ou um conjunto de telas sem funcionalidade real.

O objetivo é criar um sistema utilizável, com banco de dados persistente, regras de negócio consistentes, operações rastreáveis, integrações preparadas para funcionar com serviços externos e testes automatizados.

Você deve trabalhar de maneira progressiva, documentada e verificável. Cada funcionalidade implementada precisa estar conectada às demais partes do sistema quando isso fizer parte do fluxo de negócio.

Não afirme que uma funcionalidade está concluída se ela estiver representada apenas por uma interface visual, dados fictícios ou uma integração simulada.

Quando uma integração depender de credenciais, aprovação de aplicativo, contrato comercial, homologação ou acesso externo, desenvolva o conector e seu mecanismo de configuração, documente a dependência e sinalize claramente o que ainda precisa ser habilitado.

2. VISÃO ESTRATÉGICA DO PRODUTO

Desenvolver um ERP + CRM + MES + BI, com arquitetura preparada para SaaS multiempresa, que centralize os processos comerciais, industriais, financeiros, fiscais, logísticos e administrativos de uma empresa de impressão 3D.

O sistema deverá permitir administrar uma operação completa desde a captação do cliente até a entrega do produto e a conciliação financeira da venda.

O fluxo empresarial que orienta o projeto é:

CAPTAÇÃO DO CLIENTE → CRM → ORÇAMENTO → PEDIDO → PAGAMENTO → PLANEJAMENTO INDUSTRIAL → ORDEM DE PRODUÇÃO → IMPRESSÃO 3D → QUALIDADE → ACABAMENTO → ESTOQUE DE PRODUTOS ACABADOS → FATURAMENTO → EXPEDIÇÃO → ENTREGA → CONCILIAÇÃO FINANCEIRA → CONTABILIDADE → PÓS-VENDA.

Esse fluxo deve ser suportado por módulos integrados e por um modelo de dados consistente.

A plataforma deverá servir inicialmente a uma empresa que comercializa produtos próprios, peças personalizadas, miniaturas, acessórios e outros itens fabricados por impressão 3D.

Entretanto, a arquitetura deverá permitir atender, futuramente, diferentes fabricantes, marcas, operações, CNPJs e unidades produtivas, sem misturar dados, estoque, finanças, clientes ou arquivos de empresas distintas.

2.1. Princípios fundamentais

1. Uma única fonte oficial para cada informação empresarial.
2. Nenhum pedido duplicado em decorrência de integrações.
3. Nenhuma movimentação financeira sem origem identificável.
4. Nenhuma baixa de estoque sem rastreabilidade.
5. Nenhuma ordem de produção sem ficha técnica ou roteiro aplicável.
6. Nenhuma alteração técnica relevante sem histórico de versões.
7. Nenhum indicador gerencial sem definição e origem dos dados.
8. Nenhuma integração crítica sem monitoramento e tratamento de falhas.
9. Nenhum lançamento contábil sem vínculo com sua origem e justificativa.
10. Nenhuma ação financeira ou industrial sensível executada por IA sem autorização adequada.
11. Nenhum dado de uma empresa disponibilizado a outra empresa.
12. Nenhuma funcionalidade apresentada como real quando ainda for apenas uma simulação.

3. REFERÊNCIAS DE PRODUTO E BENCHMARKING

Use como referências funcionais, sem copiar interfaces, marcas ou código proprietário:

3.1. TOTVS

Estudar os conceitos de:

* Planejamento e controle da produção.
* MRP e necessidades de materiais.
* Planejamento de capacidade.
* Ordens de produção.
* Compras e abastecimento.
* Controle de estoque.
* Custos industriais.
* Manutenção de equipamentos.
* Qualidade e rastreabilidade.
* Gestão financeira e administrativa.

Aplicação no projeto: construir um módulo industrial capaz de transformar a demanda comercial em planos de produção e necessidades de materiais.

Referência: https://www.totvs.com/

3.2. SAP e SAP Business One

Estudar os conceitos de:

* Governança de dados mestres.
* Integração entre documentos.
* Trilha de auditoria.
* Controle de aprovações.
* Planejamento financeiro.
* Fluxo de caixa previsto e realizado.
* Compras, vendas e estoque integrados.
* Centros de custo.
* Gestão de materiais.
* Rastreabilidade de operações.
* Segregação de responsabilidades.
* Fechamento financeiro e contábil.

Aplicação no projeto: assegurar consistência entre os módulos e permitir reconstruir o histórico de qualquer operação empresarial.

Referência: https://www.sap.com/brazil/

3.3. Bling

Estudar os conceitos de:

* Gestão de pedidos.
* Integração com marketplaces.
* Cadastro centralizado de produtos.
* Estoque multicanal.
* Emissão fiscal.
* Financeiro.
* Logística.
* Ordens de produção.
* Sincronização de vendas e estoque.

Aplicação no projeto: desenvolver uma experiência comercial simples e eficiente, com operações integradas e poucos cadastros redundantes.

Referência: https://www.bling.com.br/

3.4. Olist

Estudar os conceitos de:

* Centralização de pedidos.
* Operação multicanal.
* Gestão de marketplaces.
* Estoque e anúncios.
* Logística.
* Gestão de preços por canal.
* Integração comercial e financeira.

Aplicação no projeto: desenvolver um hub multicanal que consolide vendas e permita analisar a rentabilidade real de cada canal.

Referência: https://olist.com/

3.5. Odoo

Estudar a arquitetura modular e as relações entre:

* CRM.
* Vendas.
* Estoque.
* Compras.
* Manufatura.
* Contabilidade.
* Projetos.
* Automação.
* Aplicações adicionais.

Aplicação no projeto: adotar domínios de negócio bem definidos, com módulos que possam evoluir sem exigir a reconstrução de toda a plataforma.

Referência: https://www.odoo.com/

3.6. Omie e Conta Azul

Estudar a experiência de gestão financeira, os processos empresariais e as possibilidades de integração com aplicações externas.

Referências:

https://www.omie.com.br/

https://contaazul.com/

3.7. Nuvemshop

Estudar:

* API de comércio eletrônico.
* Webhooks.
* Pedidos.
* Catálogo.
* Estoque.
* Variações.
* Eventos de pagamento e cancelamento.
* Aplicativos e integrações.

Referência: https://dev.nuvemshop.com.br/

3.8. Ferramentas analíticas

Estudar conceitos de dashboards, modelagem analítica, filtros, detalhamento de indicadores e governança de métricas utilizados por plataformas como Microsoft Power BI.

Referência: https://powerbi.microsoft.com/

Importante: trate essas referências como material de estudo. Verifique a documentação oficial atual de cada fornecedor antes de implementar qualquer integração ou afirmar compatibilidade.

4. ARQUITETURA GERAL DO SISTEMA

Antes de implementar módulos, defina e documente a arquitetura técnica.

4.1. Estratégia arquitetural

Comece preferencialmente com um monólito modular bem estruturado, evitando a complexidade prematura de dezenas de microsserviços.

Separe claramente os domínios de negócio, as responsabilidades e as interfaces internas.

A arquitetura deverá permitir a extração futura de serviços independentes quando volume, disponibilidade ou necessidades de escala justificarem essa decisão.

Os domínios mínimos são:

1. Identidade, autenticação e autorização.
2. Organizações, empresas e unidades.
3. CRM e relacionamento.
4. Catálogo e engenharia de produtos.
5. Vendas e pedidos.
6. Integrações comerciais.
7. Estoque e almoxarifado.
8. Compras e fornecedores.
9. Planejamento e controle da produção.
10. Execução industrial e máquinas.
11. Qualidade e manutenção.
12. Custos e precificação.
13. Financeiro e tesouraria.
14. Fiscal e contábil.
15. Logística e expedição.
16. Marketing e campanhas.
17. BI, relatórios e inteligência artificial.
18. Administração, auditoria e observabilidade.

4.2. Stack tecnológica

Primeiro, inspecione o repositório existente e identifique as tecnologias, convenções, dependências e decisões já adotadas.

Se o projeto ainda não tiver uma stack definida, avalie uma arquitetura moderna com:

* Frontend: TypeScript com Next.js e React.
* Interface: biblioteca de componentes consistente, acessível e responsiva.
* Backend: TypeScript com NestJS ou estrutura equivalente bem modularizada.
* API: REST documentada com OpenAPI; GraphQL somente se houver justificativa concreta.
* Banco transacional: PostgreSQL.
* ORM: Prisma ou Drizzle, conforme a compatibilidade e a necessidade de controle das consultas.
* Filas: Redis com BullMQ ou uma solução equivalente, com persistência e retentativas adequadas.
* Armazenamento de arquivos: serviço compatível com S3 para STL, 3MF, imagens, documentos e anexos.
* Autenticação: solução segura com sessões ou tokens adequados, recuperação de acesso e autenticação multifator quando aplicável.
* Testes: unitários, integração, contratos de API e testes de ponta a ponta.
* Observabilidade: logs estruturados, métricas, rastreamento de erros e alertas.
* Deploy: ambientes separados de desenvolvimento, homologação e produção.
* CI/CD: validação automática, testes, migrações controladas e implantação segura.

Essas tecnologias são recomendações iniciais, não exigências cegas. Avalie o repositório, os requisitos de implantação, o custo operacional e a capacidade de manutenção antes de decidir.

Não introduza dependências desnecessárias nem altere a stack existente sem justificar a mudança.

4.3. Requisitos transversais

Implemente desde o início:

* Identificador único e rastreável para cada entidade relevante.
* Datas armazenadas de forma consistente, com apresentação no fuso horário configurado pela empresa.
* Valores financeiros com tipos decimais adequados, nunca com cálculos monetários baseados em ponto flutuante impreciso.
* Unidades de medida explícitas.
* Controle de concorrência para operações de estoque e financeiro.
* Transações de banco de dados para operações críticas.
* Idempotência em operações que possam ser repetidas.
* Registro de auditoria.
* Tratamento de erros.
* Permissões por função e por organização.
* Paginação, filtros e ordenação.
* Arquivamento lógico quando adequado.
* Versionamento de APIs.
* Testes automatizados.
* Backups e procedimentos de recuperação.
* Proteção de segredos e credenciais.
* Monitoramento das integrações.
* Exportação dos dados empresariais.

5. ETAPA 1 — FUNDAÇÃO, CRM, COMÉRCIO E ERP OPERACIONAL

Objetivo: construir uma base funcional capaz de administrar clientes, produtos, vendas, pedidos, estoque, compras, custos e financeiro.

Não avance para uma integração industrial complexa sem que os dados comerciais e os processos centrais estejam consistentes.

5.1. Autenticação e estrutura multiempresa

Implementar:

* Cadastro de organização.
* Cadastro de empresa e CNPJ.
* Unidades operacionais.
* Usuários.
* Convites de usuários.
* Perfis e permissões.
* Papéis administrativos.
* Controle de acesso por organização.
* Preferências regionais e fiscais.
* Configurações de moeda, fuso horário e idioma.
* Registro de atividade.
* Recuperação de senha.
* Gestão de sessões.
* Autenticação multifator quando aplicável.

Papéis iniciais sugeridos:

* Administrador.
* Proprietário ou diretor.
* Gerente comercial.
* Vendedor.
* Gerente industrial.
* Operador de produção.
* Almoxarife.
* Comprador.
* Financeiro.
* Contador ou consultor contábil.
* Expedição.
* Atendimento.
* Auditor somente leitura.

Permissões devem ser granulares. Um operador de impressão não deve conseguir modificar regras tributárias ou excluir lançamentos financeiros.

5.2. CRM

Criar um CRM com:

Cadastro de contatos

* Pessoas físicas e jurídicas.
* Nome e dados de contato.
* CPF ou CNPJ quando necessário e autorizado.
* Endereços.
* Origem do lead.
* Consentimentos e preferências de comunicação.
* Histórico de atendimento.
* Histórico de compras.
* Tags e segmentos.
* Responsável comercial.
* Data do último contato.
* Próxima atividade.
* Observações e arquivos anexos.

Aplicar princípios de minimização de dados e LGPD. Não armazenar informações pessoais desnecessárias.

Funil comercial

Implementar um pipeline configurável com estágios como:

1. Novo lead.
2. Contato iniciado.
3. Qualificação.
4. Orçamento em elaboração.
5. Orçamento enviado.
6. Negociação.
7. Ganho.
8. Perdido.
9. Pós-venda.

Registrar motivo de perda, valor estimado, origem, responsável, datas e histórico de transições.

Permitir tarefas, lembretes, comentários e atividades futuras.

Orçamentos

Permitir criar orçamentos com:

* Produtos existentes.
* Produtos personalizados.
* Quantidades.
* Variações.
* Descontos.
* Prazos estimados.
* Frete estimado.
* Condições de pagamento.
* Validade.
* Arquivos e referências visuais.
* Aprovação comercial.
* Conversão em pedido sem duplicar os itens ou perder o histórico.

CRM orientado à impressão 3D

Permitir registrar solicitações de fabricação sob encomenda, anexando arquivos, desenhos, referências e especificações.

Orçamentos personalizados deverão encaminhar informações técnicas à área de engenharia antes da aprovação definitiva quando a peça exigir análise de viabilidade.

5.3. Cadastro de produtos

Cada produto deve possuir:

* SKU interno único.
* Nome.
* Descrição.
* Categoria.
* Marca.
* Imagens.
* Variações.
* Peso e dimensões.
* Unidade de venda.
* Código de barras quando aplicável.
* Situação ativa ou inativa.
* Preço de venda.
* Preços por canal.
* Regras promocionais.
* Custo de referência.
* Margem mínima.
* NCM e demais informações fiscais aplicáveis.
* Composição de kits.
* Relação com ficha técnica industrial.
* Relação com arquivos 3D.
* Histórico de alterações.

Distinguir produto comercial, versão técnica, arquivo digital e ficha de fabricação.

5.4. Vendas e pedidos

Implementar:

* Pedidos manuais.
* Pedidos importados.
* Pedidos de loja virtual.
* Pedidos de marketplace.
* Pedidos B2B.
* Vendas presenciais.
* Pagamentos parciais.
* Descontos autorizados.
* Cancelamentos.
* Devoluções.
* Reembolsos.
* Histórico de status.
* Reserva de estoque.
* Integração com o financeiro.
* Integração com a produção.
* Rastreamento do pedido.

O pedido deverá possuir estados controlados e transições válidas.

Não confundir:

* Pedido criado.
* Pagamento autorizado.
* Pagamento capturado ou confirmado.
* Pedido liberado para produção.
* Pedido em produção.
* Pedido concluído.
* Pedido faturado.
* Pedido despachado.
* Pedido entregue.
* Pedido cancelado ou devolvido.

Cada canal pode ter regras específicas. O modelo interno deve normalizar os estados sem apagar a informação original recebida do canal.

5.5. Estoque inicial

Implementar:

* Cadastro de depósitos.
* Endereços de armazenamento.
* Produtos acabados.
* Matérias-primas.
* Componentes.
* Materiais de embalagem.
* Reservas.
* Entradas.
* Saídas.
* Transferências.
* Ajustes.
* Inventários.
* Estoque mínimo.
* Lotes.
* Histórico de movimentações.

Toda movimentação deve registrar origem, destino quando aplicável, responsável, data, quantidade e motivo.

Não permitir que duas operações concorrentes consumam a mesma quantidade disponível.

5.6. Compras e fornecedores

Implementar:

* Cadastro de fornecedores.
* Cotações.
* Comparação de preços.
* Pedidos de compra.
* Aprovação por valor.
* Recebimento.
* Divergências.
* Contas a pagar originadas das compras.
* Histórico de preços.
* Prazo de entrega.
* Avaliação do fornecedor.
* Previsão de necessidade de materiais.

5.7. Custos e precificação inicial

Criar um motor de cálculo com:

* Matéria-prima.
* Componentes.
* Embalagem.
* Mão de obra.
* Energia.
* Custo-hora de máquina.
* Perdas.
* Comissões.
* Taxas de pagamento.
* Frete subsidiado.
* Publicidade atribuída.
* Tributos estimados.
* Custos indiretos.

Separar custo industrial, custo comercial, margem de contribuição e resultado gerencial.

Permitir comparar preço de venda, preço mínimo, margem desejada e resultado por canal.

5.8. Critérios de aceite da Etapa 1

A etapa só estará concluída quando for possível:

1. Criar uma empresa e usuários com permissões diferentes.
2. Cadastrar clientes, produtos e fornecedores.
3. Criar um orçamento e convertê-lo em pedido.
4. Registrar um pagamento sem duplicar o recebimento.
5. Reservar estoque e impedir venda acima da disponibilidade configurada.
6. Criar compras e movimentar o estoque.
7. Consultar histórico de pedidos e movimentações.
8. Calcular custo estimado e margem de contribuição.
9. Visualizar dados persistidos após reiniciar a aplicação.
10. Executar os testes automatizados correspondentes.

⸻

6. ETAPA 2 — FÁBRICA 3D, PCP, MRP E EXECUÇÃO INDUSTRIAL

Objetivo: transformar o ERP em uma plataforma de gestão industrial especializada em impressão 3D.

Essa é a principal diferenciação do produto em relação aos ERPs generalistas.

6.1. Engenharia de produto e arquivos 3D

Implementar:

* Cadastro de arquivos STL e 3MF.
* Armazenamento seguro.
* Versionamento.
* Metadados.
* Autor e responsável técnico.
* Histórico de alterações.
* Aprovação de versões.
* Relação entre arquivo, produto e ficha técnica.
* Registro de licença e direitos de uso comercial.
* Controle de acesso a arquivos.
* Arquivos anexos, fotos e documentação.

Não permitir que uma alteração no arquivo substitua silenciosamente a versão vinculada a uma ordem de produção já iniciada.

O G-code pode ser armazenado como artefato de produção quando necessário, respeitando sua compatibilidade com a máquina, o firmware e o perfil utilizado.

6.2. Ficha técnica industrial

Cada produto fabricável deverá possuir uma ficha técnica com:

* Produto comercial relacionado.
* Versão da ficha.
* Arquivo de origem.
* Perfil de fatiamento.
* Material.
* Cor.
* Quantidade de filamentos.
* Consumo previsto por material.
* Tempo estimado.
* Máquina ou classe de máquina compatível.
* Quantidade de peças por mesa.
* Requisitos de preparação.
* Suportes e parâmetros relevantes.
* Acabamento.
* Montagem.
* Controle de qualidade.
* Embalagem.
* Tempo de mão de obra.
* Taxa histórica de falhas.
* Rendimento esperado.
* Critérios de aprovação.

Os dados previstos deverão ser diferenciados dos valores efetivamente realizados.

6.3. Cadastro de impressoras

Cada máquina deverá possuir:

* Identificador.
* Fabricante.
* Modelo.
* Número de série quando aplicável.
* Localização.
* Data de aquisição.
* Custo de aquisição.
* Vida útil estimada.
* Horas acumuladas.
* Estado operacional.
* Capacidade e compatibilidades.
* Materiais suportados.
* Restrições de cor.
* Histórico de manutenção.
* Consumo elétrico de referência.
* Custo-hora calculado.
* Perfil de operação.
* Integração disponível.
* Histórico de falhas.

Estados sugeridos:

* Disponível.
* Preparando.
* Imprimindo.
* Pausada.
* Aguardando material.
* Aguardando operador.
* Falha.
* Em manutenção.
* Desativada.

6.4. PCP — Planejamento e Controle da Produção

Implementar:

* Ordens de produção.
* Planejamento por prazo.
* Planejamento por lote.
* Capacidade finita ou aproximação configurável de capacidade.
* Prioridades.
* Compatibilidade de máquinas.
* Materiais disponíveis.
* Reservas de materiais.
* Dependências entre operações.
* Calendário de produção.
* Tempo de preparação.
* Tempo de impressão.
* Tempo de acabamento.
* Tempo de inspeção.
* Tempo de embalagem.
* Previsão de conclusão.
* Identificação de gargalos.

O planejador deverá evitar programar simultaneamente uma máquina para ordens incompatíveis.

6.5. MRP — necessidades de materiais

Calcular necessidades com base em:

* Pedidos confirmados.
* Previsões de demanda, quando ativadas.
* Estoque disponível.
* Materiais reservados.
* Ordens abertas.
* Listas de materiais.
* Perdas previstas.
* Estoque de segurança.
* Prazo de fornecimento.
* Lotes mínimos de compra.
* Regras de reposição.

Exibir sugestões de compra, fabricação e transferência de materiais.

Não realizar compras automaticamente sem autorização configurada.

6.6. Otimização de lotes

Criar um planejador capaz de sugerir agrupamentos de peças na mesma mesa de impressão.

Considerar:

* Máquina compatível.
* Volume disponível.
* Material.
* Cor.
* Perfil de impressão.
* Orientação.
* Tempo de impressão.
* Prazo dos pedidos.
* Troca de material.
* Risco de falha conjunta.
* Quantidade necessária.
* Regras de qualidade.

A otimização inicial pode utilizar heurísticas transparentes e regras configuráveis.

Não afirmar que a disposição geométrica das peças está otimizada se o sistema não possuir um algoritmo de posicionamento 3D adequado.

O planejamento deverá permitir intervenção manual, visualização do lote e registro da decisão final.

6.7. MES — execução industrial

Implementar uma interface de chão de fábrica para:

* Iniciar ordem.
* Confirmar preparação.
* Registrar início e término.
* Pausar e retomar.
* Registrar falhas.
* Informar material consumido.
* Registrar quantidade produzida.
* Registrar quantidade aprovada.
* Registrar quantidade rejeitada.
* Registrar reimpressões.
* Encaminhar peças para acabamento.
* Aprovar inspeção.
* Finalizar lote.

A aplicação deve funcionar em computador, tablet e celular.

6.8. Integração com impressoras

Criar uma arquitetura de conectores por fabricante e modelo.

Antes de implementar cada conector, verificar:

* Existência de API oficial.
* Autorização para uso.
* Compatibilidade do modelo.
* Possibilidade de obter telemetria.
* Possibilidade de enviar trabalhos.
* Limitações de firmware.
* Requisitos de rede.
* Dependências de software local.
* Segurança das credenciais.

Implementar modos de operação:

1. Automático: quando houver integração validada.
2. Assistido: envio ou monitoramento parcial.
3. Manual: apontamentos realizados pelo operador.

Nunca presumir que todas as impressoras Bambu Lab, Creality, Prusa, Anycubic, Snapmaker ou de outros fabricantes possuem a mesma capacidade de integração.

Para a primeira operação, priorize os modelos efetivamente utilizados pela empresa.

6.9. Qualidade e perdas

Registrar:

* Defeito.
* Máquina.
* Operador.
* Material.
* Lote de filamento.
* Versão do arquivo.
* Perfil de impressão.
* Tempo perdido.
* Quantidade descartada.
* Material desperdiçado.
* Custo do retrabalho.
* Ação corretiva.
* Resultado da reinspeção.

Criar indicadores de rendimento, taxa de falha e custo da não qualidade.

6.10. Manutenção preventiva

Implementar:

* Horas de funcionamento.
* Calendário de manutenção.
* Checklists.
* Peças de reposição.
* Histórico de intervenções.
* Tempo de indisponibilidade.
* Alertas de manutenção.
* Aprovação de retorno à operação.

6.11. Critérios de aceite da Etapa 2

Deve ser possível:

1. Cadastrar uma impressora e sua capacidade.
2. Criar um produto fabricável com ficha técnica.
3. Vincular arquivos e versões.
4. Gerar ordem de produção a partir de pedido.
5. Reservar materiais.
6. Planejar a ordem em uma máquina compatível.
7. Registrar início, conclusão e perdas.
8. Registrar inspeção e quantidade aprovada.
9. Atualizar o estoque de produtos acabados.
10. Comparar custo planejado com custo realizado.
11. Consultar o histórico completo da produção.
12. Executar testes para falhas, cancelamentos e concorrência.

⸻

7. ETAPA 3 — INTEGRAÇÕES, MULTICANAL, LOGÍSTICA E AUTOMAÇÕES

Objetivo: integrar o sistema com os serviços externos que viabilizam vendas, comunicação, pagamentos, expedição e contabilidade.

7.1. Arquitetura do hub de integrações

Criar um módulo central para:

* Cadastro de conectores.
* Credenciais.
* Autorização.
* Estado da conexão.
* Última sincronização.
* Histórico de execuções.
* Eventos recebidos.
* Eventos enviados.
* Retentativas.
* Erros.
* Alertas.
* Limites de API.
* Logs de integração.
* Reprocessamento.
* Versionamento.
* Saúde do serviço.

Usar APIs oficiais e métodos autorizados.

Implementar idempotência, tratamento de duplicidades, filas duráveis, retentativas com backoff e reconciliação periódica.

Para webhooks, implementar validação de assinatura quando suportada, deduplicação, armazenamento do evento e processamento assíncrono.

7.2. Mercado Livre

Criar conector para:

* Autenticação e autorização.
* Importação de pedidos.
* Atualização de status.
* Cadastro e sincronização de anúncios quando autorizado.
* Mapeamento de SKUs.
* Preços.
* Estoque.
* Informações de envio.
* Etiquetas, quando suportadas pelo fluxo autorizado.
* Devoluções e cancelamentos.
* Taxas e informações financeiras disponíveis.
* Mensagens, quando permitidas.
* Monitoramento da integração.

Referência: https://developers.mercadolivre.com.br/

7.3. Shopee

Criar conector para:

* Autorização.
* Pedidos.
* Catálogo.
* Anúncios.
* Variações.
* Estoque.
* Preços.
* Logística.
* Cancelamentos.
* Informações financeiras disponíveis.
* Eventos e notificações.

Referência: https://open.shopee.com/

7.4. Nuvemshop

Criar conector para:

* Pedidos.
* Produtos.
* Variações.
* Estoque.
* Pagamentos.
* Cancelamentos.
* Clientes.
* Eventos por webhook.
* Atualização de status.
* Sincronização de catálogo.

Referência: https://dev.nuvemshop.com.br/

7.5. Outros canais

Desenvolver arquitetura extensível para futuros conectores com:

* Amazon.
* Outros marketplaces.
* Lojas virtuais.
* Sistemas B2B.
* Integrações com pontos de venda.

Não criar dependências rígidas entre o núcleo do ERP e um marketplace específico.

7.6. Regras de estoque multicanal

Criar um serviço central de disponibilidade para venda.

Considerar:

* Estoque físico.
* Reservas.
* Pedidos pendentes.
* Estoque de segurança.
* Produtos em quarentena.
* Estoque por depósito.
* Estoque por canal.
* Tempo de sincronização.
* Pedidos importados ainda não processados.

Implementar prevenção de overselling e políticas de reserva.

A atualização do estoque deverá ser consistente e recuperável após falhas.

7.7. WhatsApp Business Platform

Criar integração oficial para:

* Receber mensagens quando autorizado.
* Vincular conversas aos contatos do CRM.
* Enviar mensagens transacionais.
* Atualizar clientes sobre pedidos.
* Enviar notificações de produção.
* Enviar rastreamento.
* Gerenciar modelos de mensagem.
* Registrar entregas e falhas.
* Registrar consentimento.
* Gerenciar descadastramento.
* Aplicar limites e regras de envio.

Avaliar a API oficial da Meta e provedores autorizados quando necessário.

Referência: https://developers.facebook.com/docs/whatsapp/

Não implementar disparos não autorizados, técnicas de evasão de limites ou automações que violem as políticas dos provedores.

7.8. Meta Ads e Google Ads

Criar conectores para coletar dados autorizados de campanhas, como:

* Campanha.
* Grupo de anúncios.
* Anúncio.
* Investimento.
* Impressões.
* Cliques.
* Conversões atribuídas.
* Custo por resultado.
* Receita atribuída quando disponível.
* Período.
* Conta de anúncios.

Relacionar esses dados aos pedidos por meio de identificadores de campanha, parâmetros UTM, eventos de conversão e mecanismos de atribuição disponíveis.

Referências:

https://developers.facebook.com/docs/marketing-apis/

https://developers.google.com/google-ads/api/docs/start

Não confundir conversões atribuídas com causalidade comprovada.

7.9. Automação de marketing

Preparar integrações com ferramentas como RD Station e outras plataformas compatíveis.

Recursos:

* Sincronização de leads.
* Segmentação.
* Campanhas.
* Eventos de conversão.
* Nutrição.
* Recuperação de orçamentos.
* Pós-venda.
* Recompra.
* Gestão de consentimento.

7.10. Pagamentos e bancos

Criar uma camada de pagamentos independente do provedor.

Avaliar conectores com:

* Mercado Pago.
* Gateways de pagamento.
* Adquirentes.
* Provedores de Pix.
* Bancos com APIs autorizadas.
* Open Finance quando aplicável e permitido.

Implementar:

* Pagamentos.
* Parcelamentos.
* Reembolsos.
* Chargebacks.
* Tarifas.
* Recebíveis.
* Liquidações.
* Conciliação.
* Eventos de pagamento.
* Reconciliação com pedidos.

Não armazenar dados sensíveis de cartão diretamente quando isso puder ser evitado por meio de provedores de pagamento apropriados.

7.11. Logística

Avaliar integrações com:

* Melhor Envio.
* Correios.
* Transportadoras.
* Plataformas de gestão de fretes.
* Serviços de rastreamento.

Referência: https://docs.melhorenvio.com.br/

Implementar:

* Cotação.
* Seleção de serviço.
* Peso e dimensões finais.
* Etiquetas.
* Documentos de expedição.
* Rastreamento.
* Ocorrências.
* Devoluções.
* Custo efetivo do frete.
* Atualização de status.

7.12. Integrações contábeis

Preparar conectores ou exportadores para SCI, Omie, Conta Azul e outros sistemas que possuam interfaces adequadas.

Não presumir que exista API pública disponível para todos os produtos ou planos.

Implementar interfaces de integração para:

* Plano de contas.
* Centros de custo.
* Lançamentos.
* Documentos fiscais.
* Contas a pagar e receber.
* Conciliações.
* XMLs e documentos.
* Balancetes ou dados contábeis aplicáveis.
* Exportação e importação estruturada.

Validar formatos, contratos, licenças, regras fiscais e disponibilidade de APIs antes de implementar cada integração.

7.13. Critérios de aceite da Etapa 3

Deve ser possível:

1. Configurar um conector sem alterar o núcleo do ERP.
2. Importar pedidos de um canal autorizado.
3. Prevenir a duplicação de pedidos.
4. Sincronizar estoque de forma controlada.
5. Monitorar falhas de integração.
6. Reprocessar eventos com segurança.
7. Relacionar pagamentos aos pedidos.
8. Emitir ou registrar etiquetas quando a integração suportar a operação.
9. Atualizar rastreamento.
10. Visualizar o histórico de sincronização.
11. Exportar informações contábeis em formato validado.
12. Executar testes com respostas simuladas e testes reais de homologação quando houver credenciais.

⸻

8. ETAPA 4 — FINANCEIRO, FISCAL, CONTABILIDADE E BI AVANÇADO

Objetivo: transformar o sistema em uma plataforma confiável de gestão financeira, controle de resultados, compliance e tomada de decisão.

8.1. Plano de contas

Implementar um plano de contas configurável por empresa, com:

* Código.
* Nome.
* Conta sintética ou analítica.
* Natureza.
* Conta superior.
* Centro de custo.
* Regras de classificação.
* Vigência.
* Histórico de alterações.

Permitir vincular contas a produtos, categorias, canais, departamentos e operações.

8.2. Contas a pagar e receber

Implementar:

* Lançamentos.
* Parcelas.
* Vencimentos.
* Liquidações parciais.
* Juros.
* Multas.
* Descontos.
* Reembolsos.
* Transferências.
* Contas bancárias.
* Centros de custo.
* Aprovação de pagamentos.
* Anexos.
* Recorrências.
* Previsões.
* Baixas e estornos rastreáveis.

8.3. Fluxo de caixa

Criar fluxo de caixa realizado e projetado.

Separar:

* Saldo bancário.
* Saldo contábil.
* Recebíveis ainda não liquidados.
* Pagamentos previstos.
* Obrigações vencidas.
* Compromissos futuros.
* Transferências internas.
* Projeções.

Criar projeções para:

* 7 dias.
* 30 dias.
* 60 dias.
* 90 dias.
* Períodos personalizados.

Criar cenários conservador, base e otimista.

Permitir simular:

* Queda de vendas.
* Crescimento de demanda.
* Aumento de custos.
* Atraso de recebimentos.
* Compra de equipamentos.
* Contratação de funcionários.
* Expansão de estoque.
* Aumento do investimento em anúncios.

As projeções devem identificar suas premissas e não se apresentar como valores realizados.

8.4. Conciliação financeira

Criar mecanismos para conciliar:

* Extratos bancários.
* Pix.
* Cartões.
* Marketplaces.
* Gateways.
* Taxas.
* Recebíveis.
* Reembolsos.
* Chargebacks.
* Transferências.
* Contas a pagar.

Implementar sugestões automáticas de correspondência, com aprovação humana quando necessário.

Registrar divergências e permitir investigação.

8.5. DRE gerencial

Implementar uma demonstração gerencial com estrutura configurável:

* Receita bruta.
* Descontos.
* Devoluções.
* Tributos incidentes sobre vendas.
* Receita líquida.
* Custo dos produtos vendidos.
* Lucro bruto.
* Despesas variáveis comerciais.
* Margem de contribuição.
* Despesas operacionais.
* Resultado operacional.
* Depreciação e outros itens pertinentes.
* Resultado final estimado.

A classificação e os cálculos devem ser documentados e configuráveis de acordo com o regime e as políticas da empresa.

Não apresentar uma DRE gerencial como substituta automática das demonstrações contábeis oficiais.

8.6. Custos industriais

Implementar comparação entre custo previsto e realizado por:

* Produto.
* Versão técnica.
* Lote.
* Máquina.
* Material.
* Ordem de produção.
* Canal de venda.
* Período.

Considerar:

* Material consumido.
* Perdas.
* Energia.
* Tempo de máquina.
* Depreciação.
* Mão de obra.
* Preparação.
* Acabamento.
* Embalagem.
* Retrabalho.
* Rateio de custos indiretos.

Documentar o método de custeio utilizado e permitir configurações adequadas.

8.7. Rentabilidade por canal

Calcular:

* Receita.
* Descontos.
* Tributos aplicáveis.
* Comissões.
* Taxas.
* Frete subsidiado.
* Custo industrial.
* Publicidade atribuída.
* Devoluções.
* Margem de contribuição.
* Resultado gerencial.

Permitir comparar canais sem confundir faturamento bruto com lucro.

8.8. Fiscal e contabilidade

Implementar uma arquitetura fiscal extensível, com regras versionadas.

Considerar:

* NCM.
* CFOP.
* CST ou CSOSN, conforme aplicável.
* Regras de ICMS, IPI, PIS/COFINS e demais tributos pertinentes.
* Documentos fiscais aplicáveis.
* Entradas.
* Saídas.
* Devoluções.
* Cancelamentos.
* XMLs.
* Escrituração e exportação de dados.
* Fechamento mensal.
* Integração contábil.

As regras devem ser validadas por profissionais qualificados e atualizadas conforme a legislação.

Não inventar alíquotas, classificações ou tratamentos tributários.

Preparar o sistema para mudanças legais, incluindo alterações relacionadas à reforma tributária brasileira, sem presumir que regras futuras sejam iguais às atuais.

8.9. Dashboards

Criar um conjunto consistente de painéis.

Dashboard executivo

* Receita.
* Margem de contribuição.
* Resultado gerencial.
* Saldo disponível.
* Caixa projetado.
* Pedidos abertos.
* Pedidos atrasados.
* Taxa de falhas de produção.
* Ocupação das máquinas.
* Estoque crítico.

Dashboard comercial

* Vendas por canal.
* Ticket médio.
* Conversão.
* Funil comercial.
* Clientes novos.
* Recompra.
* Receita por produto.
* Margem por canal.
* Campanhas.
* Orçamentos pendentes.

Dashboard industrial

* Máquinas disponíveis.
* Máquinas ocupadas.
* Ordens em execução.
* Produção prevista.
* Produção concluída.
* Taxa de aprovação.
* Taxa de falhas.
* Consumo de material.
* Custo-hora.
* Gargalos.

Dashboard de estoque

* Saldo por depósito.
* Materiais críticos.
* Giro.
* Cobertura.
* Itens sem movimentação.
* Materiais reservados.
* Compras pendentes.
* Perdas.

Dashboard financeiro

* Saldo por conta.
* Entradas previstas.
* Saídas previstas.
* Contas vencidas.
* Recebíveis.
* Conciliações pendentes.
* Fluxo de caixa.
* DRE.
* Rentabilidade por canal.

Dashboard de integrações

* Conectores ativos.
* Última sincronização.
* Eventos processados.
* Eventos com falha.
* Pedidos pendentes.
* Taxas de erro.
* Alertas.
* Tempo de processamento.

Todos os dashboards deverão usar métricas centralmente definidas, filtros consistentes, detalhamento até os registros de origem e indicação da data de atualização.

8.10. Critérios de aceite da Etapa 4

Deve ser possível:

1. Consultar fluxo de caixa realizado e projetado.
2. Conciliar recebíveis de diferentes canais.
3. Consultar DRE gerencial.
4. Analisar rentabilidade por produto e canal.
5. Comparar custos previstos e realizados.
6. Acompanhar obrigações fiscais e financeiras.
7. Exportar dados para revisão contábil.
8. Identificar lançamentos sem conciliação.
9. Rastrear cada indicador até sua origem.
10. Testar cálculos com cenários conhecidos e resultados esperados.

⸻

9. ETAPA 5 — INTELIGÊNCIA ARTIFICIAL, AUTOMAÇÃO E ESCALA SAAS

Objetivo: ampliar a capacidade analítica e operacional do sistema, mantendo controle, segurança e transparência.

9.1. Assistente empresarial de IA

Criar um assistente capaz de responder a perguntas como:

* Quais produtos têm a maior margem de contribuição?
* Por que o caixa projetado está diminuindo?
* Quais pedidos estão em risco de atraso?
* Quais materiais precisam ser comprados?
* Qual máquina apresenta mais falhas?
* Quais canais geram melhor resultado?
* Qual foi o custo real de determinado lote?
* Quais clientes não compram há determinado período?
* Quais campanhas apresentam pior desempenho?
* Qual cenário de produção é mais adequado para os pedidos atuais?

A IA deverá consultar ferramentas e dados autorizados, nunca inventar valores ou resultados.

As respostas deverão incluir período analisado, critérios relevantes e referências aos registros consultados.

Não conceder acesso irrestrito ao banco de dados à IA.

9.2. Previsão de demanda

Desenvolver gradualmente modelos que utilizem:

* Histórico de vendas.
* Sazonalidade.
* Campanhas.
* Estoque.
* Prazo de reposição.
* Tendências por produto.
* Capacidade de produção.
* Taxa de cancelamento.

Apresentar previsões com intervalo de incerteza e indicadores de qualidade.

9.3. Planejamento inteligente da produção

O sistema deverá recomendar:

* Quais lotes produzir.
* Quando iniciar cada ordem.
* Quais máquinas são compatíveis.
* Quais pedidos têm prioridade.
* Quais materiais precisam ser comprados.
* Quais ordens ameaçam os prazos.
* Quais agrupamentos reduzem preparações e trocas.

As recomendações precisam respeitar restrições técnicas, capacidade e regras de negócio.

9.4. Automação de processos

Criar um motor de automações configurável, baseado em eventos, condições e ações autorizadas.

Exemplos:

* Pagamento confirmado → liberar pedido.
* Pedido liberado → verificar materiais e gerar planejamento.
* Material abaixo do mínimo → sugerir compra.
* Ordem atrasada → alertar responsável.
* Pedido expedido → enviar notificação autorizada.
* Recebível vencido → criar tarefa financeira.
* Integração falhou → alertar e agendar nova tentativa.
* Margem abaixo do limite → solicitar aprovação.
* Fechamento mensal → gerar lista de pendências.

Cada automação deve possuir histórico de execução, controle de permissões e possibilidade de desativação.

9.5. SaaS multiempresa

Preparar:

* Planos de assinatura.
* Limites por plano.
* Controle de consumo.
* Cobrança recorrente.
* Gestão de assinaturas.
* Onboarding.
* Provisionamento de empresas.
* Isolamento de dados.
* Configurações específicas por cliente.
* Catálogo de integrações.
* Administração global.
* Monitoramento de uso.
* Exportação e encerramento de conta.
* Políticas de retenção e exclusão de dados.

O administrador global da plataforma não deverá ter acesso indiscriminado aos dados privados das empresas clientes.

Acesso de suporte deverá seguir regras documentadas, com permissões restritas e auditoria.

9.6. Critérios de aceite da Etapa 5

Deve ser possível:

1. Consultar indicadores por linguagem natural com dados reais.
2. Identificar a origem dos números apresentados.
3. Executar automações autorizadas.
4. Monitorar falhas das automações.
5. Avaliar previsões contra resultados reais.
6. Criar empresas isoladas.
7. Configurar planos e limites.
8. Testar isolamento de dados entre empresas.
9. Exportar dados empresariais.
10. Auditar operações administrativas e acessos sensíveis.

⸻

10. REGRAS OBRIGATÓRIAS DE INTEGRAÇÃO

Todos os conectores deverão seguir um padrão comum.

10.1. Contrato de integração

Cada conector deverá documentar:

* Provedor.
* Escopos e permissões.
* Autenticação.
* Recursos suportados.
* Eventos disponíveis.
* Limites de API.
* Estratégia de sincronização.
* Mapeamento de entidades.
* Tratamento de erros.
* Retentativas.
* Idempotência.
* Monitoramento.
* Procedimento de reconciliação.
* Requisitos de homologação.
* Limitações conhecidas.

10.2. Separação entre dados internos e externos

Não permitir que estruturas específicas de um marketplace contaminem diretamente o modelo central.

Criar adaptadores para converter os dados externos em entidades internas padronizadas.

Preservar os identificadores externos para rastreabilidade.

10.3. Consistência e recuperação

Implementar:

* Identificadores idempotentes.
* Controle de eventos repetidos.
* Filas persistentes.
* Retentativas com backoff.
* Tratamento de falhas permanentes.
* Dead-letter queue ou mecanismo equivalente.
* Reconciliação periódica.
* Alertas operacionais.
* Registro de mudanças de estado.

Nunca assumir que webhooks serão recebidos exatamente uma vez, em ordem perfeita ou sem atraso.

10.4. Gestão de credenciais

Armazenar tokens e segredos em mecanismos seguros.

Nunca inserir credenciais reais no código-fonte, nos testes versionados ou nos logs.

Implementar renovação, revogação e atualização de credenciais quando suportadas pelo provedor.

⸻

11. REQUISITOS DE UX/UI

O sistema deve ter uma interface moderna, profissional, clara e apropriada para operações empresariais.

Não desenvolver uma interface genérica com muitas telas desconectadas.

11.1. Diretrizes visuais

* Layout responsivo.
* Navegação lateral organizada por módulos.
* Cabeçalho com busca global.
* Breadcrumbs.
* Filtros persistentes quando apropriado.
* Tabelas com ordenação e paginação.
* Formulários com validação clara.
* Feedback de sucesso e erro.
* Estados de carregamento.
* Estados vazios úteis.
* Acessibilidade.
* Contraste adequado.
* Componentes consistentes.
* Atalhos para operações frequentes.
* Confirmação de operações destrutivas.
* Histórico e trilha de auditoria acessíveis a usuários autorizados.

11.2. Dashboard inicial

O dashboard inicial deve apresentar uma visão executiva com:

* Faturamento.
* Margem de contribuição.
* Caixa disponível.
* Caixa projetado.
* Pedidos pendentes.
* Pedidos em produção.
* Pedidos atrasados.
* Máquinas operacionais.
* Materiais críticos.
* Alertas de integração.
* Obrigações financeiras próximas.
* Atividades comerciais pendentes.

Não usar números fictícios como se fossem dados reais.

Em ambientes sem dados, apresentar estados vazios claros, instruções para iniciar a operação e demonstrações identificadas explicitamente como exemplos.

11.3. Ações contextualizadas

A partir de um pedido, o usuário deverá conseguir acessar, conforme suas permissões:

* Cliente.
* Pagamento.
* Ordem de produção.
* Reserva de materiais.
* Nota fiscal.
* Expedição.
* Rastreamento.
* Histórico de eventos.

Evitar a necessidade de procurar manualmente o mesmo registro em diversos módulos.

⸻

12. SEGURANÇA, LGPD E GOVERNANÇA

Implementar segurança como requisito estrutural.

* Princípio do menor privilégio.
* Isolamento de organizações.
* Controle de acesso por função.
* Autenticação segura.
* Gestão de sessões.
* Criptografia em trânsito.
* Proteção de segredos.
* Auditoria.
* Limitação de requisições.
* Validação de entradas.
* Proteção contra injeção.
* Proteção contra CSRF, XSS e demais riscos aplicáveis.
* Política de backups.
* Testes de recuperação.
* Gestão de vulnerabilidades.
* Dependências atualizadas.
* Retenção e exclusão de dados.
* Gestão de consentimentos.
* Procedimentos para incidentes.

Utilize o OWASP Top 10 e práticas de desenvolvimento seguro como referências.

Não implementar acesso a arquivos privados por URLs públicas permanentes.

Não permitir que uma organização consulte pedidos, arquivos, contatos ou documentos financeiros de outra organização.

⸻

13. DOCUMENTAÇÃO OBRIGATÓRIA

Manter a documentação atualizada no repositório.

Criar, no mínimo:

* README.md — apresentação e execução do projeto.
* docs/PRODUCT_VISION.md — visão e objetivos.
* docs/ROADMAP.md — cinco etapas e prioridades.
* docs/ARCHITECTURE.md — arquitetura técnica.
* docs/DATA_MODEL.md — entidades e relacionamentos.
* docs/DOMAIN_RULES.md — regras de negócio.
* docs/INTEGRATIONS.md — catálogo de conectores.
* docs/FINANCIAL_MODEL.md — regras financeiras e indicadores.
* docs/MANUFACTURING.md — PCP, MRP, MES e fabricação 3D.
* docs/SECURITY.md — segurança e permissões.
* docs/TEST_STRATEGY.md — estratégia de testes.
* docs/DECISIONS/ — decisões arquiteturais.
* docs/ACCEPTANCE_CRITERIA.md — critérios de aceite.
* docs/OPERATIONS.md — implantação, monitoramento e recuperação.

Registrar decisões arquiteturais importantes, incluindo alternativas consideradas e justificativas.

Atualizar a documentação quando o comportamento implementado mudar.

⸻

14. TESTES E QUALIDADE

Cada funcionalidade relevante deverá possuir testes adequados.

14.1. Testes unitários

Cobrir:

* Cálculo de custos.
* Cálculo de margens.
* Transições de status.
* Regras de estoque.
* Regras de pagamento.
* Cálculos de capacidade.
* Validação de permissões.
* Regras de conciliação.
* Cálculos de fluxo de caixa.

14.2. Testes de integração

Cobrir:

* Banco de dados.
* Filas.
* Webhooks.
* Adaptadores de marketplaces.
* Pagamentos.
* Estoque.
* Financeiro.
* Ordens de produção.
* Exportação contábil.

14.3. Testes ponta a ponta

Validar fluxos completos, incluindo:

1. Criar cliente.
2. Cadastrar produto.
3. Criar pedido.
4. Confirmar pagamento.
5. Reservar materiais.
6. Gerar ordem de produção.
7. Registrar impressão.
8. Aprovar qualidade.
9. Finalizar estoque.
10. Expedir pedido.
11. Registrar recebimento financeiro.
12. Conciliar movimentações.

14.4. Testes de falhas

Simular:

* Evento duplicado.
* Pagamento repetido.
* Cancelamento em andamento.
* Falta de material.
* Falha de impressora.
* Falha de API.
* Token expirado.
* Reembolso parcial.
* Divergência de estoque.
* Concorrência entre pedidos.
* Tentativa de acesso a outra empresa.
* Falha durante fechamento financeiro.

Não considerar o sistema pronto apenas porque a interface abre ou o build é concluído.

⸻

15. MÉTODO DE EXECUÇÃO DO PROJETO

Siga rigorosamente este método.

Fase A — Descoberta e diagnóstico

Antes de modificar o código:

1. Inspecione o repositório.
2. Identifique a stack.
3. Verifique arquivos existentes.
4. Identifique funcionalidades já implementadas.
5. Execute os testes existentes, quando possível.
6. Identifique riscos, lacunas e dependências.
7. Não sobrescreva trabalho válido sem justificativa.
8. Crie o documento de diagnóstico.
9. Registre dúvidas técnicas que realmente bloqueiem decisões.

Se o repositório estiver vazio, crie a estrutura inicial recomendada.

Fase B — Planejamento

Defina:

* Arquitetura.
* Domínios.
* Modelo de dados.
* Estratégia de autenticação.
* Estratégia multiempresa.
* Contratos de API.
* Fluxos prioritários.
* Estrutura de testes.
* Plano de implantação.
* Critérios de aceite.

Não gaste tempo criando documentos extensos sem aplicação prática. Toda decisão deve orientar a implementação.

Fase C — Desenvolvimento incremental

Desenvolva uma funcionalidade completa por vez.

Para cada funcionalidade:

1. Defina a regra de negócio.
2. Implemente o modelo de dados.
3. Implemente a lógica de negócio.
4. Implemente a API.
5. Implemente a interface.
6. Adicione permissões.
7. Adicione logs e auditoria.
8. Escreva os testes.
9. Execute os testes.
10. Atualize a documentação.

Priorize fluxos completos e funcionais em vez de muitas telas incompletas.

Fase D — Validação

Ao finalizar cada módulo:

* Execute os testes.
* Revise segurança.
* Verifique a persistência.
* Verifique os relacionamentos.
* Verifique os estados de erro.
* Teste as permissões.
* Valide os cálculos.
* Verifique regressões.
* Documente limitações.

Fase E — Entrega

Ao concluir uma etapa, apresentar:

* Funcionalidades implementadas.
* Arquivos e módulos criados.
* Alterações no banco.
* Migrações realizadas.
* Testes executados.
* Resultados dos testes.
* Integrações funcionais.
* Integrações pendentes de credenciais.
* Limitações conhecidas.
* Riscos.
* Próximos passos.

Nunca declarar uma integração real como concluída se ela tiver sido testada apenas com dados simulados.

⸻

16. REGRAS PARA O AGENTE DE PROGRAMAÇÃO

1. Não tente implementar todas as etapas simultaneamente.
2. Não entregue somente um plano: depois do diagnóstico e do planejamento, comece a implementar a primeira entrega viável.
3. Não desenvolva apenas protótipos estáticos.
4. Não crie botões sem ações funcionais.
5. Não use dados fictícios em telas operacionais sem identificação explícita.
6. Não invente endpoints de APIs externas.
7. Não invente credenciais, resultados de integração ou capacidades de equipamentos.
8. Não introduza dependências desnecessárias.
9. Não replique regras de negócio em diversos lugares.
10. Não duplique cálculos financeiros em componentes de interface.
11. Não permita acesso cruzado entre organizações.
12. Não faça alterações destrutivas no banco sem migração e plano de recuperação.
13. Não ignore erros dos serviços externos.
14. Não deixe erros de compilação conhecidos sem registro.
15. Não esconda limitações.
16. Não implemente automações financeiras críticas sem controles de autorização.
17. Não interrompa o progresso para perguntar sobre detalhes que possam ser resolvidos com padrões seguros e decisões documentadas.
18. Quando houver uma dúvida que possa comprometer arquitetura, segurança, legislação ou dados, registre-a e peça esclarecimento antes de assumir riscos.
19. Sempre que uma funcionalidade estiver parcialmente pronta, descreva o que falta.
20. Priorize segurança, consistência, manutenção e utilidade real.

17. ORDEM DE PRIORIDADE

Em caso de conflito entre prioridades, utilize a seguinte ordem:

1. Segurança e integridade dos dados.
2. Consistência financeira e de estoque.
3. Correção das regras de negócio.
4. Fluxos operacionais completos.
5. Integrações confiáveis.
6. Usabilidade.
7. Observabilidade e manutenção.
8. Desempenho.
9. Inteligência e automação avançada.
10. Refinamentos visuais secundários.

Não sacrificar a integridade financeira ou industrial para acelerar a entrega de funcionalidades visuais.

18. PRIMEIRA MISSÃO: INICIAR O DESENVOLVIMENTO

Comece agora.

Execute a Etapa A, de descoberta e diagnóstico, no repositório atual.

Em seguida:

1. Apresente um resumo objetivo do estado do projeto.
2. Identifique a stack e as ferramentas disponíveis.
3. Crie ou atualize a documentação inicial.
4. Defina a arquitetura proposta.
5. Estruture o roadmap das cinco etapas.
6. Identifique as decisões que precisam ser tomadas antes de avançar.
7. Escolha a primeira entrega funcional da Etapa 1.
8. Implemente essa entrega no próprio projeto.
9. Execute os testes.
10. Registre os resultados e os próximos passos.

A primeira entrega deve estabelecer a fundação do sistema: estrutura do projeto, configuração de ambiente, persistência, autenticação, organizações e isolamento multiempresa, conforme a stack e o estado atual do repositório.

Não tente implementar todo o ERP nessa primeira execução.

O objetivo é criar uma fundação correta sobre a qual cada etapa posterior possa ser construída.

Ao terminar, apresente um relatório de execução contendo:

* O que foi analisado.
* O que foi criado ou alterado.
* Como executar o sistema.
* Como executar os testes.
* O que está funcionando de verdade.
* O que ainda depende de configuração.
* Quais riscos foram identificados.
* Qual é a próxima tarefa recomendada.

RESULTADO FINAL ESPERADO

Ao concluir as cinco etapas, o produto deverá ser uma plataforma empresarial integrada capaz de administrar:

* CRM e relacionamento.
* Vendas e pedidos multicanal.
* Catálogo e engenharia de produtos.
* Produção e planejamento industrial.
* Impressoras 3D e lotes.
* Materiais, estoque e compras.
* Custos e precificação.
* Financeiro e fluxo de caixa.
* Fiscal e contabilidade.
* Expedição e rastreamento.
* WhatsApp e automação comercial.
* Anúncios e campanhas.
* APIs e integrações externas.
* BI e dashboards executivos.
* Inteligência artificial empresarial.
* Segurança, auditoria e governança.
* Operação multiempresa e SaaS.

A plataforma deverá combinar a robustez de processos de um ERP empresarial, a simplicidade operacional de uma solução comercial moderna e a especialização industrial necessária para gerenciar uma fábrica de impressão 3D.

Comece pela fundação, valide cada etapa e evolua o sistema de forma incremental. Não entregue apenas a aparência de um ERP: construa um sistema de gestão real, confiável, integrado e preparado para crescer.
