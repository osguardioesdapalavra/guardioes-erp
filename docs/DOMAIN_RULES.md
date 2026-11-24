# Regras de negócio implementadas

## Acesso
1. Login não revela se o e-mail existe (mesma mensagem e tempo semelhante).
2. 5 falhas por e-mail ou 30 por IP em 15 minutos bloqueiam novas tentativas.
3. Senha: mínimo 10 caracteres, letras e números, fora da lista de senhas comuns.
4. Trocar ou redefinir a senha encerra as demais sessões.
5. Link de redefinição: 1 hora, uso único; pedir redefinição para e-mail inexistente não dá erro nem envia nada.

## Organizações e empresas
6. Criar organização é atômico: organização + 13 papéis padrão + criador como Administrador + (opcional) primeira empresa e unidade.
7. CNPJ validado pelos dígitos verificadores, aceitando o formato **alfanumérico** (IN RFB 2.229/2024). Único por organização; o mesmo CNPJ pode existir em organizações diferentes.
8. Empresa arquivada não recebe novas unidades. Nada é apagado: arquivar preserva o histórico.

## Equipe e papéis
9. A organização sempre mantém ao menos um Administrador ativo (vale para trocar papel e suspender, com trava contra alterações simultâneas).
10. Ninguém altera o próprio papel nem se suspende.
11. Só quem tem `roles.manage` convida Administradores e altera permissões; o Administrador sempre tem todas as permissões.
12. Alterar permissões de um papel vale na próxima ação de quem o tem (sem precisar sair).
13. Suspender um membro corta o acesso na hora e tira a organização ativa das sessões dele.
14. Convite: 7 dias, uso único, aceito apenas pelo e-mail convidado; não se convida quem já é membro nem se duplica convite pendente.

## Catálogo e estoque
17. SKU em maiúsculas, único por organização. Tipo e unidade não mudam depois do primeiro movimento.
18. Kit não guarda saldo: o estoque é dos componentes. Composição não aceita ciclos.
19. Saldo nunca fica negativo e reservado nunca passa do físico: o banco recusa, mesmo com operações simultâneas.
20. Todo saldo nasce de um movimento com motivo; correção é um novo movimento (ajuste ou inventário), nunca edição.
21. Inventário registra a contagem e lança só a diferença.
22. Transferência gera dois movimentos ligados (saída e entrada) na mesma transação.
23. Reserva repetida para a mesma origem não duplica. Baixa e liberação só em reserva ativa.
24. Item com saldo não pode ser arquivado. A Coleção Origem entra na instalação (script `instalar:origem`, sem botão na tela): só cria o que falta e nunca cria saldo. Organização nova de outro cliente começa com catálogo vazio.

## Pedidos (0.3)
- Número sequencial por organização (P00001…), sem buracos por corrida (contador com trava de linha).
- Preço sempre do catálogo no momento da venda (copiado para o item do pedido). Total = subtotal − desconto + frete, conferido pelo banco.
- Desconto até 10% do subtotal com "sales.manage"; acima disso exige "sales.discount".
- **Pronta entrega** reserva o estoque ao criar o pedido; kits viram seus componentes com estoque (ex.: KIT-3 = 3 PACOTE-ORIGEM + 1 CAIXA-ENVIO). Sem saldo, o pedido inteiro é recusado.
- **Pré-venda** não reserva estoque: gera demanda de produção. Exige lote; o lote tem capacidade em pedidos pagos. Lote cheio não aceita pedido novo; o pagamento só entra acima do limite com marcação explícita (fica no histórico).
- Capacidade conferida com trava de linha no lote: pagamentos simultâneos não estouram o limite (testado com 6 pagamentos para 3 vagas).
- Fluxo: aguardando pagamento → pago → em produção (só pré-venda) → separado → enviado → entregue; cancelamento até a separação. Separar reserva (pré-venda), enviar baixa as reservas, cancelar libera.
- Pagamento idempotente pela referência (repetir não duplica; outra referência é conflito). Cancelar pedido pago avisa que o estorno é no meio de pagamento (financeiro ainda não existe).
- A mesma referência externa (ex.: GP-12345 do checkout) não entra duas vezes no mesmo canal: base da importação da pré-venda depois de 30/11.
- Histórico de status só inclusão; toda ação também vai para a auditoria.
- Permissões: criar/editar/pagar "sales.manage"; produção "production.plan" ou "sales.manage"; separar/enviar/entregar "shipping.manage" ou "sales.manage"; cancelar "sales.cancel".

## Transversais
15. Toda alteração relevante gera linha na auditoria (com antes/depois quando há edição), na mesma transação.
16. Criações via API aceitam `Idempotency-Key`: repetir devolve o mesmo resultado; mesma chave com outro conteúdo é rejeitada; chamadas simultâneas com a mesma chave executam uma vez.

