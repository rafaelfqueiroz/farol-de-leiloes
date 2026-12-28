// SPEC-010 BR-010-04, #269: the privacy policy, version 0.3. Over 0.2 it names Amazon SES as the
// e-mail sender, with its suppression list, and the availability monitor (UptimeRobot); it says what
// Stripe receives to bill a subscription, adds the record of sent e-mails and the backups, and
// covers advisor offices: members, invitations and clients, what each sees and how long it is kept
// (SPEC-011). A point not yet decided is stated as not defined.
//
// Published without the draft mark by the owner's decision of 2026-12-27. `draft: false` here does
// NOT record a lawyer's review: that is a separate validation record (BR-010-26). A published
// version is never edited: its hash is pinned, and a change is a new version.
import type { LegalDocumentSource } from './legal-document.js';

const CONTENT = `# Política de Privacidade (versão 0.3)

## 1. Controlador e encarregado

- Identificação do controlador: ainda não definida.
- Encarregado pelo tratamento de dados (DPO): ainda não definido. Canal de contato: o suporte da plataforma.

## 2. Finalidades e categorias de dados (BR-010-02)

- Conta e acesso — nome, e-mail, telefone, senha (guardada apenas como hash) e, no acesso com Google, o identificador do Google. Base proposta: execução de contrato.
- Comprovação de aceite e de consentimentos — contas, versões aceitas, data e hora e forma do aceite. Base proposta: obrigação legal e prestação de contas.
- Funcionalidades usadas pela conta — favoritos, filtros salvos, alertas, lembretes e preferências de notificação. Base proposta: execução de contrato.
- Registro dos e-mails enviados à conta — o tipo de mensagem, o endereço de destino, o resultado do envio e quando, para comprovar o envio (SPEC-008). Base proposta: execução de contrato.
- Perfil de investidor — orçamento, objetivo e necessidade de financiamento, para o Radar e a pontuação de aderência (SPEC-013). Base proposta: execução de contrato.
- Gestão de aquisições — jornadas, custos, aportes e histórico (SPEC-016, SPEC-018). Base proposta: execução de contrato.
- Documentos e fotos de jornadas (SPEC-017), guardados por 5 anos após o encerramento da jornada (BR-010-18).
- Terceiros presentes em documentos (proprietários anteriores, ocupantes) — análise jurídica e processual (SPEC-015, SPEC-024); análise desligada em produção até a validação jurídica (BR-010-25).
- Matrículas publicadas pela Caixa — a plataforma guarda cópia da matrícula de imóveis anunciados, que pode conter dados de proprietários anteriores e de outras pessoas; contas com e-mail confirmado podem abri-la, e a cópia é mantida enquanto existir o registro do imóvel. Base proposta: legítimo interesse (art. 7º, IX).
- Busca por linguagem natural — o texto que o titular digita na descrição da busca é enviado ao operador de inteligência artificial para ser convertido em filtros; nada da conta (nome, e-mail, identificador) é enviado, e a plataforma não guarda o texto nem a resposta. Base proposta: execução de contrato.
- Assinaturas de escritórios — identificadores do escritório, da conta compradora e do provedor de pagamentos; sem valores e sem dados de cartão (SPEC-012).
- Cobrança das assinaturas — o Stripe recebe o nome, o e-mail e o identificador da conta que contrata, para recibos, faturas, avisos de cobrança e o portal de cobrança (SPEC-012). Base proposta: execução de contrato.
- Escritórios de assessoria e seus membros — nome do escritório, qual conta é membro, o papel (titular ou membro), as datas de entrada e saída, como a saída aconteceu e qual membro a fez, qual membro mudou o nome do escritório e quando, o pedido para passar a titularidade (de qual membro, a qual membro, quando, até quando e a recusa), quando foi enviado a um membro o último e-mail desse pedido, e cada troca de titular (de quem, para quem, a pedido de qual membro e quando) (SPEC-011). Base proposta: execução de contrato.
- O que os membros de um escritório veem uns dos outros — nome, e-mail, papel e data de entrada; o titular vê também se a conta de um membro está desativada; um pedido para passar a titularidade é visto só pelo titular e por quem o recebeu, e o e-mail do pedido diz a quem o recebe o nome do titular e o do escritório.
- Convites para um escritório — o e-mail da pessoa convidada, mesmo que ela ainda não tenha conta, qual membro convidou e quando; o convite vale por 7 dias, e os membros do escritório veem os convites pendentes (SPEC-011). Base legal ainda não definida.
- Clientes de um escritório — o e-mail e o nome informado pelo escritório ao convidar, a situação do vínculo (pendente, ativo ou encerrado) e quando; o vínculo só passa a valer se a pessoa aceitar, e ela pode encerrá-lo a qualquer momento (SPEC-011). Base legal ainda não definida.
- O que um escritório vê do seu cliente — nome, e-mail e telefone da conta enquanto o vínculo está ativo; depois de encerrado, apenas o nome. O escritório não vê buscas, favoritos, filtros salvos, lembretes nem dados de outros escritórios (SPEC-011).
- Suporte — solicitações e mensagens enviadas ao suporte (SPEC-009).
- Registro de acesso administrativo — qual administrador pesquisou contas (sem guardar o texto pesquisado) ou leu qual conta ou registro, sob qual concessão de suporte, quando houver, e quando (BR-002-27).
- Situação da conta — quando um administrador desativa, reativa ou encerra uma conta, ficam registrados qual administrador, a ação, quando e o motivo escrito por ele. Base proposta: legítimo interesse (art. 7º, IX).
- Sessões e segurança — sessões, vínculos de confirmação e recuperação de conta, contadores de tentativas de acesso por e-mail e origem.

## 3. Tabela campo → finalidade (BR-010-06)

Cada campo coletado no cadastro e no perfil tem uma finalidade declarada; um campo sem finalidade não é coletado.

| Campo | Onde é coletado | Finalidade | Base legal proposta |
| --- | --- | --- | --- |
| \`name\` | cadastro e perfil | Identificar o titular na conta e nas comunicações. | Execução de contrato — art. 7º, V |
| \`email\` | cadastro | Identidade de acesso da conta; envio de confirmação, recuperação e avisos da conta. | Execução de contrato — art. 7º, V |
| \`phone\` | perfil | Dado de contato opcional, visível à administração da plataforma para atendimento e administração da conta e, quando o titular aceitar o convite de um escritório, também a esse escritório enquanto o vínculo estiver ativo. Hoje a plataforma não envia mensagens a esse número. Avisos por WhatsApp, quando existirem, dependerão do consentimento específico (seção 6) e da confirmação do número. | Execução de contrato — art. 7º, V; WhatsApp: consentimento específico (seção 6) |
| \`password\` | cadastro | Autenticar o titular; guardada somente como hash, nunca exibida. | Execução de contrato — art. 7º, V |

## 4. Compartilhamento e operadores

- Operadores — pagamentos (Stripe), inteligência artificial (Google Cloud — Vertex AI, modelo Gemini), arquivos e cópias de segurança (Cloudflare R2), acesso com Google, monitoramento de erros (Sentry), envio de e-mail (Amazon Web Services — Amazon SES), WhatsApp (quando o canal for lançado), hospedagem (Hostinger) e banco de dados (MongoDB Atlas).
- Envio de e-mail pelo Amazon SES (Amazon Web Services) — finalidade: entregar os e-mails da plataforma (confirmação e recuperação de conta, lembretes, avisos, resumos e suporte). Dados enviados: endereço de e-mail do destinatário, nome e conteúdo da mensagem (nos e-mails de suporte, inclusive o assunto e o texto da solicitação). Processamento na região de São Paulo (\`sa-east-1\`). Base proposta: execução de contrato.
- O Amazon SES mantém uma lista de endereços bloqueados (endereços que devolveram mensagens ou marcaram um e-mail como indesejado) e informa devoluções e reclamações ao responsável pela plataforma.
- Transferência internacional de dados para operadores fora do Brasil (LGPD art. 33).
- Envio de e-mails — o processamento é em São Paulo, mas o operador é uma empresa dos Estados Unidos; o enquadramento como transferência internacional e o mecanismo do art. 33 da LGPD ainda não estão definidos.
- Transferência internacional na busca por linguagem natural — o texto da busca é processado nos Estados Unidos (multirregião \`us\` do Google Cloud), porque nenhum modelo Gemini atual é processado em São Paulo; mecanismo do art. 33 da LGPD ainda não definido.
- O Google Cloud não usa os dados do cliente para treinar modelos sem permissão; pode registrar o conteúdo enviado para detectar abuso.
- Documentos de leilão (matrículas e outros) não são enviados ao operador de inteligência artificial; nenhum documento é enviado antes da decisão registrada em #264.
- Monitoramento de disponibilidade (UptimeRobot) — apenas páginas públicas; não recebe dados pessoais de titulares.
- O que cada operador recebe e o que nunca recebe (por exemplo, a plataforma não recebe dados de cartão).

## 5. Retenção

- Dados da conta — até a exclusão da conta e até 30 dias depois (BR-010-15).
- Cópias de segurança — dados já apagados podem permanecer nas cópias até a rotação, em até 30 dias (BR-010-15).
- Convites para escritórios que não podem mais ser usados, e o registro de quem nunca aceitou ser cliente, são apagados 7 dias depois (SPEC-011).
- Documentos de jornadas encerradas — 5 anos após o encerramento (BR-010-18); a exclusão da conta não encurta esse prazo (BR-010-20).
- Registros de aceite, cobrança e acesso administrativo — prazos definidos com o advogado (Q-21); até lá não são apagados.
- Situação da conta — o histórico (quem fez, qual ação e quando) é mantido depois da exclusão da conta, com prazo ainda não definido; o motivo escrito é apagado com os dados da conta.
- Membros de escritórios — com a exclusão da conta, o vínculo com a pessoa e a data do último e-mail sobre a titularidade são apagados; ficam o papel, as datas, as trocas de titular e um código aleatório, que distingue as ações de quem saiu sem dizer quem é; o nome do escritório não é apagado; prazo e base legal ainda não definidos.
- Lista de endereços bloqueados do Amazon SES — o endereço permanece na lista até ser removido, e a exclusão da conta na plataforma não o remove; prazo e tratamento de pedidos de exclusão ainda não definidos.

## 6. Consentimento para WhatsApp (BR-010-27)

- A plataforma ainda não envia mensagens por WhatsApp e, enquanto o canal não existir, não pede este consentimento.
- Respostas registradas antes do lançamento do canal não serão usadas para envio; são guardadas como comprovação e constam da exportação dos dados.
- No lançamento, o consentimento será pedido como escolha própria, opcional, separada dos termos e não marcada por padrão; recusar não impedirá criar nem usar a conta.
- O titular poderá retirar o consentimento a qualquer momento e, desde a retirada, nenhuma mensagem será enviada.
- Consentir não liga nenhuma mensagem por si só; continuam necessários a escolha por evento e o telefone verificado.

## 7. Direitos do titular (BR-010-08 a BR-010-17)

- Acesso aos dados e exportação em formato estruturado, em até 15 dias; o histórico de situação da conta e os motivos registrados não fazem parte da exportação.
- Correção de nome e telefone pelo próprio titular; e-mail imutável; demais correções por solicitação ao suporte.
- Exclusão da conta mediante nova autenticação — a conta é encerrada de imediato e os dados pessoais são apagados ou anonimizados em até 30 dias, salvo o que a lei obriga a manter.
- Nomes de pessoas removidas aparecem como "usuário removido", com pseudônimo estável por jornada (BR-010-28).

## 8. Cookies

- O produto não usa cookies não essenciais; adicionar algum exige rever este texto.

## 9. Versões

- Todas as versões publicadas permanecem disponíveis com a data de vigência, e o titular vê quais aceitou e quando (BR-010-04).
`;

export const PRIVACY_0_3: LegalDocumentSource = {
  type: 'privacy',
  version: '0.3',
  // 00:00 in Brasília (UTC-3) of Wednesday 30/12/2026.
  effectiveAt: new Date('2026-12-30T03:00:00.000Z'),
  draft: false,
  title: 'Política de Privacidade',
  banner: null,
  content: CONTENT,
};
