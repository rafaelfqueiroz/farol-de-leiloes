# DRAFT — not served, not in force, awaiting the lawyer's approval (#181)

This file is a proposal for the next version of the privacy policy. The application does not read it. The policy the product serves is in `backend/src/privacy/legal/`, and publishing an approved text means adding it there as a new version.

**Based on:** version **0.2** (`backend/src/privacy/legal/privacy-0.2.ts`), the newest in the repository. 0.2 is itself a draft outline that has not taken effect; the version in force is 0.1.

**Changes from 0.2:** Amazon Web Services (Amazon SES) named as the e-mail sender (section 4, with its retention note in section 5), the availability-monitoring topic that SECURITY.md §9 reserves for the next version, and advisor offices and their members (sections 2 and 5, SPEC-011; the invitations and the clients are added with the code that stores them). Everything else is the 0.2 text. Points marked _[a definir com o advogado]_ are open and assert no legal conclusion.

---

# Política de Privacidade — esqueleto de tópicos (versão 0.3)

> **RASCUNHO — pendente de revisão jurídica.** Este documento é apenas uma lista de tópicos que o texto final deverá cobrir. Não é o texto jurídico e não deve ser lido como tal. As bases legais abaixo são propostas.

## 1. Controlador e encarregado

- Tópico: identificação do controlador [a definir, depende dos termos da parceria].
- Tópico: encarregado pelo tratamento de dados (DPO) e canal de contato [a definir antes do lançamento].

## 2. Finalidades e categorias de dados (BR-010-02)

- Tópico: conta e acesso — nome, e-mail, telefone, senha (guardada apenas como hash) e, no acesso com Google, o identificador do Google. Base proposta: execução de contrato.
- Tópico: comprovação de aceite e de consentimentos — contas, versões aceitas, data e hora e forma do aceite. Base proposta: obrigação legal e prestação de contas.
- Tópico: funcionalidades usadas pela conta — favoritos, filtros salvos, alertas, lembretes e preferências de notificação. Base proposta: execução de contrato.
- Tópico: perfil de investidor — orçamento, objetivo e necessidade de financiamento, para o Radar e a pontuação de aderência (SPEC-013). Base proposta: execução de contrato.
- Tópico: gestão de aquisições — jornadas, custos, aportes e histórico (SPEC-016, SPEC-018). Base proposta: execução de contrato.
- Tópico: documentos e fotos de jornadas (SPEC-017), guardados por 5 anos após o encerramento da jornada (BR-010-18).
- Tópico: terceiros presentes em documentos (proprietários anteriores, ocupantes) — análise jurídica e processual (SPEC-015, SPEC-024); recurso desligado em produção até a validação jurídica (BR-010-25).
- Tópico: busca por linguagem natural — o texto que o titular digita na descrição da busca é enviado ao operador de inteligência artificial para ser convertido em filtros; nada da conta (nome, e-mail, identificador) é enviado, e a plataforma não guarda o texto nem a resposta. Base proposta: execução de contrato.
- Tópico: assinaturas de escritórios — identificadores do escritório, da conta compradora e do provedor de pagamentos; sem valores e sem dados de cartão (SPEC-012).
- Tópico: escritórios de assessoria e seus membros — nome do escritório, qual conta é membro, o papel (titular ou membro), as datas de entrada e saída, como a saída aconteceu e qual membro a fez, qual membro mudou o nome do escritório e quando, o pedido para passar a titularidade (de qual membro, a qual membro, quando, até quando e a recusa), quando foi enviado a um membro o último e-mail desse pedido, e cada troca de titular (de quem, para quem, a pedido de qual membro e quando) (SPEC-011). Base proposta: execução de contrato.
- Tópico: o que os membros de um escritório veem uns dos outros — nome, e-mail, papel e data de entrada; o titular vê também se a conta de um membro está desativada; um pedido para passar a titularidade é visto só pelo titular e por quem o recebeu, e o e-mail do pedido diz a quem o recebe o nome do titular e o do escritório.
- Tópico: suporte — solicitações e mensagens enviadas ao suporte (SPEC-009).
- Tópico: registro de acesso administrativo — qual administrador leu qual registro, sob qual concessão de suporte e quando (BR-002-27).
- Tópico: sessões e segurança — sessões, vínculos de confirmação e recuperação de conta, contadores de tentativas de acesso por e-mail e origem.

## 3. Tabela campo → finalidade (BR-010-06)

Cada campo coletado no cadastro e no perfil tem uma finalidade declarada; um campo sem finalidade não é coletado.

| Campo      | Onde é coletado   | Finalidade                                                                              | Base legal proposta                                                             |
| ---------- | ----------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `name`     | cadastro e perfil | Identificar o titular na conta e nas comunicações.                                      | Execução de contrato — art. 7º, V                                               |
| `email`    | cadastro          | Identidade de acesso da conta; envio de confirmação, recuperação e avisos da conta.     | Execução de contrato — art. 7º, V                                               |
| `phone`    | perfil            | Dado de contato opcional, visível à administração da plataforma para atendimento e administração da conta. Hoje a plataforma não envia mensagens a esse número. Avisos por WhatsApp, quando existirem, dependerão do consentimento específico (seção 6) e da confirmação do número. | Execução de contrato — art. 7º, V; WhatsApp: consentimento específico (seção 6) |
| `password` | cadastro          | Autenticar o titular; guardada somente como hash, nunca exibida.                        | Execução de contrato — art. 7º, V                                               |

## 4. Compartilhamento e operadores

- Tópico: operadores — pagamentos (Stripe), inteligência artificial (Google Cloud — Vertex AI, modelo Gemini), arquivos (Cloudflare R2), acesso com Google, monitoramento de erros (Sentry), envio de e-mail (Amazon Web Services — Amazon SES), WhatsApp (quando o canal for lançado), hospedagem (Hostinger) e banco de dados (MongoDB Atlas).
- Tópico: envio de e-mail pelo Amazon SES (Amazon Web Services) — finalidade: entregar os e-mails da plataforma (confirmação e recuperação de conta, lembretes, avisos, resumos e suporte). Dados enviados: endereço de e-mail do destinatário, nome e conteúdo da mensagem (nos e-mails de suporte, inclusive o assunto e o texto da solicitação). Processamento na região de São Paulo (`sa-east-1`). Base proposta: execução de contrato.
- Tópico: o Amazon SES mantém uma lista de endereços bloqueados (endereços que devolveram mensagens ou marcaram um e-mail como indesejado) e informa devoluções e reclamações ao responsável pela plataforma.
- Tópico: transferência internacional de dados para operadores fora do Brasil (LGPD art. 33).
- Tópico: transferência internacional no envio de e-mails — o processamento é em São Paulo, mas o operador é uma empresa dos Estados Unidos; enquadramento como transferência internacional, mecanismo do art. 33 da LGPD e cláusulas aplicáveis, inclusive se o termo de tratamento de dados da AWS basta ou se são necessárias as cláusulas-padrão da ANPD [a definir com o advogado].
- Tópico: transferência internacional na busca por linguagem natural — o texto da busca é processado nos Estados Unidos (multirregião `us` do Google Cloud), porque nenhum modelo Gemini atual é processado em São Paulo; mecanismo do art. 33 da LGPD [a definir com o advogado].
- Tópico: o Google Cloud não usa os dados do cliente para treinar modelos sem permissão; pode registrar o conteúdo enviado para detectar abuso [conferir prazos e alcance com o advogado].
- Tópico: documentos de leilão (matrículas e outros) não são enviados ao operador de inteligência artificial; nenhum documento é enviado antes da decisão registrada em #264.
- Tópico: monitoramento de disponibilidade (UptimeRobot) — apenas páginas públicas; não recebe dados pessoais de titulares.
- Tópico: o que cada operador recebe e o que nunca recebe (por exemplo, a plataforma não recebe dados de cartão).

## 5. Retenção

- Tópico: dados da conta — até a exclusão da conta e até 30 dias depois (BR-010-15).
- Tópico: documentos de jornadas encerradas — 5 anos após o encerramento (BR-010-18); a exclusão da conta não encurta esse prazo (BR-010-20).
- Tópico: registros de aceite, cobrança e acesso administrativo — prazos definidos com o advogado (Q-21); até lá não são apagados.
- Tópico: membros de escritórios — com a exclusão da conta, o vínculo com a pessoa e a data do último e-mail sobre a titularidade são apagados; ficam o papel, as datas, as trocas de titular e um código aleatório, que distingue as ações de quem saiu sem dizer quem é; o nome do escritório não é apagado [prazo e base legal a definir com o advogado].
- Tópico: lista de endereços bloqueados do Amazon SES — o endereço permanece na lista até ser removido, e a exclusão da conta na plataforma não o remove [prazo e tratamento de pedidos de exclusão a definir com o advogado].

## 6. Consentimento para WhatsApp (BR-010-27)

- Tópico: a plataforma ainda não envia mensagens por WhatsApp e, enquanto o canal não existir, não pede este consentimento.
- Tópico: respostas registradas antes do lançamento do canal não serão usadas para envio; são guardadas como comprovação e constam da exportação dos dados.
- Tópico: no lançamento, o consentimento será pedido como escolha própria, opcional, separada dos termos e não marcada por padrão; recusar não impedirá criar nem usar a conta.
- Tópico: o titular poderá retirar o consentimento a qualquer momento e, desde a retirada, nenhuma mensagem será enviada.
- Tópico: consentir não liga nenhuma mensagem por si só; continuam necessários a escolha por evento e o telefone verificado.

## 7. Direitos do titular (BR-010-08 a BR-010-17)

- Tópico: acesso aos dados e exportação completa em formato estruturado, em até 15 dias.
- Tópico: correção de nome e telefone pelo próprio titular; e-mail imutável; demais correções por solicitação ao suporte.
- Tópico: exclusão da conta mediante nova autenticação — a conta é encerrada de imediato e os dados pessoais são apagados ou anonimizados em até 30 dias, salvo o que a lei obriga a manter.
- Tópico: nomes de pessoas removidas aparecem como "usuário removido", com pseudônimo estável por jornada (BR-010-28).

## 8. Cookies

- Tópico: o produto não usa cookies não essenciais; adicionar algum exige rever este texto.

## 9. Versões

- Tópico: todas as versões publicadas permanecem disponíveis com a data de vigência, e o titular vê quais aceitou e quando (BR-010-04).
