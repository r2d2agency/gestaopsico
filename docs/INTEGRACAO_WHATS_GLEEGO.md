# Integração com o Whats Gleego

O Whats Gleego consulta e agenda chamando a API do Psico Gleego. Quem decide o que cada acesso alcança é a clínica, na tela **Whats Gleego** (só o dono da clínica entra nela).

## Tipos de acesso

| Tipo | Para quem | O que faz |
| --- | --- | --- |
| Agente (`agente`) | Agente de IA que atende no WhatsApp | Vê horários livres, agenda, remarca e cancela |
| Usuário (`usuario`) | Pessoa que usa o Whats Gleego | Visualiza a agenda e os horários livres. Com **Pode agendar pelo chat**, também agenda |

Cada acesso tem a própria chave e a própria lista de agendas. A chave aparece uma única vez e é guardada só como hash. Mudar a lista vale na chamada seguinte.

## Chamadas

Endereço: `https://<domínio>/api/integracoes/gleego/v1`. Toda chamada leva o cabeçalho `X-API-Key` e deve sair do servidor do Whats Gleego, nunca do navegador.

| Chamada | Tipo | Entrada |
| --- | --- | --- |
| `GET /conexao` | ambos | |
| `GET /horarios` | ambos | `agenda_id`, `data`, `dias` (1 a 14) |
| `GET /agenda` | usuário | `inicio`, `fim` (até 62 dias), `agenda_id` opcional |
| `GET /consultas` | agente ou usuário que agenda | `telefone` |
| `GET /pacientes` | usuário que agenda | `busca` (3 letras ou mais); só pacientes das agendas liberadas |
| `POST /consultas` | agente ou usuário que agenda | `agenda_id`, `data`, `hora`, `telefone`, `nome`, `modalidade` (`presencial` ou `online`), `paciente_id`, `novo_paciente` (`true` para outra pessoa com o mesmo telefone) |
| `POST /consultas/:id/remarcar` | agente ou usuário que agenda | `telefone`, `data`, `hora` |
| `POST /consultas/:id/cancelar` | agente ou usuário que agenda | `telefone` |
| `POST /consultas/:id/confirmar` | agente ou usuário que agenda | `telefone` |
| `POST /mensagens/retirar` | agente | |
| `POST /mensagens/resultados` | agente | `resultados: [{ id, status, erro }]`, com `status` `enviada` ou `falhou` |

Datas em `AAAA-MM-DD`, horas em `HH:MM`, no fuso informado por `/conexao`.

**O `telefone` deve ser o número de quem está na conversa, preenchido pelo sistema.** Se o modelo de IA puder escolher esse valor, um paciente consegue ver ou cancelar a consulta de outro.

## Mensagens agendadas

A clínica agenda mensagens e cria automações (lembrete, pedido de confirmação ou cobrança) na tela **Mensagens de WhatsApp**, e escolhe um agente para enviar. A cada minuto o Whats Gleego chama `/mensagens/retirar` com a chave desse agente e recebe `{ mensagens: [{ id, tipo, telefone, nome, texto, variaveis }] }`. Outros agentes recebem a lista vazia.

- `tipo` é `lembrete`, `confirmacao`, `cobranca` ou `avulsa`. Na cobrança, `variaveis` traz `valor`, `vencimento` e `pix`. `variaveis` serve para preencher modelos aprovados da Meta.
- Sem resultado em 10 minutos, a mesma mensagem é oferecida de novo com o mesmo `id`. Quem envia deve guardar o `id` para não repetir.
- Mensagens com mais de 12 horas de atraso são marcadas como não enviadas.
- As automáticas são calculadas da agenda na hora do envio, então remarcar ou cancelar a consulta já as corrige.
- A cobrança sai às 9h do dia combinado (antes, no dia ou depois do vencimento), só do que está em aberto, uma por paciente e vencimento. A feita à mão, no Financeiro, sai na hora, entre 8h e 20h.
- O pedido de confirmação não vai para quem já confirmou. Quando o paciente confirma, o agente chama `/consultas/:id/confirmar`.

## Erros

`{ "error": "mensagem", "codigo": "CODIGO" }`

| Código | HTTP | O que fazer |
| --- | --- | --- |
| `CHAVE_INVALIDA` | 401 | Pedir uma chave nova à clínica |
| `AGENDA_NAO_LIBERADA`, `SEM_PERMISSAO` | 403 | O acesso não alcança isso |
| `HORARIO_INDISPONIVEL` | 409 | Oferecer os `horarios` da resposta |
| `VARIOS_PACIENTES` | 409 | Perguntar para quem é e repetir com `paciente_id` |
| `PACIENTE_NAO_CADASTRADO` | 409 | O acesso só agenda para quem já está cadastrado |
| `AGUARDA_APROVACAO` | 409 | A clínica precisa aprovar antes de confirmar |
| `NOME_OBRIGATORIO` | 400 | Pedir o nome; o paciente será cadastrado |
| `CONSULTA_NAO_ENCONTRADA` | 404 | Consulta inexistente, passada ou de outro telefone |

## Quem é o paciente

- Por padrão, o acesso só agenda para paciente já cadastrado (`pode_cadastrar: false` em `/conexao`). Cadastrar pelo WhatsApp depende de **Pode cadastrar paciente novo**, ligado por acesso.
- O paciente é reconhecido pelo telefone da conversa. A equipe também pode escolher outro pelo nome, para quem mudou de número; o agente de IA não.
- A consulta fica **para conferir** quando o cadastro é novo, o nome informado difere do cadastro ou o telefone não é o do paciente. Até alguém da clínica confirmar na agenda, ela não gera cobrança nem recebe prontuário.

## Regras

- Horários livres seguem o expediente, os dias e a duração das configurações da clínica. Consultas e bloqueios ocupam o horário inteiro.
- Se a clínica exige aprovação, a consulta marcada pelo agente entra como `pending_approval` e a resposta traz `aguarda_aprovacao: true`.
- Prontuário, notas, valores e dados clínicos nunca são enviados.
- Cada agendamento, remarcação e cancelamento vai para a auditoria e avisa o profissional.
