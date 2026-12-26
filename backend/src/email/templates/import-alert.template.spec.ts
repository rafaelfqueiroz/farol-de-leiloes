// SPEC-004 BR-004-29, SPEC-008 BR-008-34, DS-30: the import alert as board E9 draws it, with every
// sentence as board E10 approved it, in both parts.
import { parse } from 'parse5';
import { describe, expect, it } from 'vitest';
import { elementsOf, textOf } from '../../common/html/html-tree.js';
import {
  alertContent,
  type ImportAlertContent,
} from '../../auctions/domain/import-alert-content.js';
import { IMPORT_ALERT_TEXT } from '../email-text.js';
import { renderEmail } from '../layout/render-email.js';
import { getImportAlertEmail } from './import-alert.template.js';

const SITE = 'https://farol.example.test';
const ALERT: ImportAlertContent = {
  date: '15/01/2027',
  outcome: 'FAILED',
  reason: 'LIST_BLOCKED',
  codes: ['LIST_BLOCKED'],
};
const render = (alert: Partial<ImportAlertContent> = {}) =>
  renderEmail(getImportAlertEmail({ ...ALERT, ...alert }), SITE);

const REASON =
  'A Caixa bloqueou o acesso à lista (proteção contra acesso automatizado). O sistema não tenta de novo no mesmo dia, para não insistir.';
const UNCHANGED =
  'Os dados dos imóveis e o horário da última atualização ficaram como estavam antes, exceto quando o resultado diz que a lista foi aplicada.';
const CODES_INTRO = 'Códigos da execução (para consultar o registro e o runbook):';
const FOOTER = 'Todos os administradores recebem este aviso, uma vez por execução.';

const P =
  'margin:12px 0 0;font-size:16px;line-height:24px;font-weight:400;color:#0F1B2B;word-break:break-word';
const HTML = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Importação da Caixa: falhou em 15/01/2027 - Farol dos Leilões</title>
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){
.e-bg{background-color:#0B1422!important;color:#E6EDF5!important}
.e-card{background-color:#111D2E!important;border-color:#24344A!important}
.e-box{background-color:#1B2B40!important;color:#E6EDF5!important}
.e-ink{color:#E6EDF5!important}
.e-muted{color:#A9B6C7!important}
.e-link{color:#8DB4E8!important}
.e-brand{color:#8DB4E8!important;border-color:#F2BE3D!important}
.e-error{color:#F28B82!important}
.e-warning{color:#F5B76B!important}
.e-button{background-color:#8DB4E8!important}
.e-button-text{color:#0B1422!important}
.e-rule{border-color:#24344A!important}
.e-section{color:#E6EDF5!important;border-color:#8DB4E8!important}
.e-pill{background-color:#1B3050!important;color:#8DB4E8!important}
}
</style>
</head>
<body class="e-bg" style="margin:0;padding:0;background:#F5F7FA">
<table class="e-bg" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F5F7FA" style="border-collapse:collapse;width:100%;background:#F5F7FA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0F1B2B"><tr><td align="center" style="padding:20px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table class="e-card" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#FFFFFF" style="border-collapse:separate;width:100%;max-width:600px;background:#FFFFFF;border:1px solid #E3E8EF;border-radius:10px"><tr><td align="left" style="padding:24px 20px">
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px"><tr><td class="e-brand" style="border-top:3px solid #E5A50A;padding:8px 0 0;font-size:16px;line-height:24px;font-weight:700;color:#1D3B63">Farol <span class="e-muted" style="font-weight:500;color:#4A5A70">dos Leilões</span></td></tr></table>
<h1 class="e-error" style="margin:0;font-size:24px;line-height:32px;font-weight:700;color:#B42318">Importação da Caixa: Falhou</h1>
<p class="e-ink" style="${P}"><strong>Dia (horário de Brasília):</strong> 15/01/2027</p>
<p class="e-ink" style="${P}"><strong>Resultado:</strong> Falhou</p>
<p class="e-ink" style="${P}"><strong>Motivo:</strong> ${REASON}</p>
<p class="e-ink" style="${P}">${UNCHANGED}</p>
<p class="e-ink" style="${P}">${CODES_INTRO}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;margin:8px 0 0;width:100%"><tr><td class="e-box" bgcolor="#EDF1F5" style="background:#EDF1F5;border-radius:6px;padding:12px 16px;font-size:14px;line-height:22px;color:#0F1B2B;word-break:break-word">LIST_BLOCKED</td></tr></table>
<div class="e-rule" style="margin:32px 0 0;padding:16px 0 0;border-top:1px solid #E3E8EF">
<p class="e-muted" style="margin:0px 0 0;font-size:13px;line-height:20px;font-weight:400;color:#4A5A70;word-break:break-word">${FOOTER}</p>
</div>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>
`;

const TEXT = `Importação da Caixa: Falhou

Dia (horário de Brasília): 15/01/2027
Resultado: Falhou
Motivo: ${REASON}

${UNCHANGED}

${CODES_INTRO}
LIST_BLOCKED

${FOOTER}
`;

describe('the import alert (board E9)', () => {
  it('is exactly this', () => {
    const mail = render();
    expect(mail.subject).toBe('Importação da Caixa: falhou em 15/01/2027 - Farol dos Leilões');
    expect(mail.text).toBe(TEXT);
    expect(mail.html).toBe(HTML);
  });

  it('has no reply line and no link', () => {
    const mail = render();
    for (const part of [mail.html, mail.text]) {
      expect(part).not.toContain('responda');
      expect(part).not.toContain('não responda');
      expect(part).not.toContain('http');
    }
  });

  it.each([
    ['FAILED', 'Falhou', 'falhou'],
    ['REJECTED_LIST', 'Lista rejeitada', 'lista rejeitada'],
    ['NO_NEW_LIST', 'Sem lista nova em dia útil', 'sem lista nova em dia útil'],
    ['COLLECTION_BLOCKED', 'Coleta de detalhes bloqueada', 'coleta de detalhes bloqueada'],
  ] as const)('names the outcome %s', (outcome, label, inSubject) => {
    const mail = render({ outcome });
    expect(mail.subject).toBe(
      `Importação da Caixa: ${inSubject} em 15/01/2027 - Farol dos Leilões`,
    );
    expect(mail.text).toContain(`Importação da Caixa: ${label}\n`);
    expect(mail.text).toContain(`\nResultado: ${label}\n`);
  });

  it('lists every code, separated by commas', () => {
    const mail = render({ codes: ['LIST_BLOCKED', 'HTTP_403'] });
    expect(mail.text).toContain(`${CODES_INTRO}\nLIST_BLOCKED, HTTP_403\n`);
    expect(mail.html).toContain('>LIST_BLOCKED, HTTP_403</td>');
  });

  it('shows a dash when the run has no code', () => {
    const mail = render({ codes: [] });
    expect(mail.text).toContain(`${CODES_INTRO}\n-\n`);
    expect(mail.html).toContain('>-</td>');
  });

  // An unknown code is the class name of an unexpected error: text that came from the run.
  it('escapes a code and holds it to one line (#196)', () => {
    const mail = render({ codes: ['<script>x</script>\nResultado: forjado'] });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;x&lt;/script&gt; Resultado: forjado</td>');
    expect(mail.text).toContain('<script>x</script> Resultado: forjado\n');
    expect(mail.text.split('\n').filter((line) => line.startsWith('Resultado:'))).toHaveLength(1);
  });

  it('says the same in the two parts, but for the brand the html draws', () => {
    const mail = render();
    const html = elementsOf(parse(mail.html))
      .filter((element) => ['h1', 'p'].includes(element.tagName))
      .map((element) => textOf(element));
    for (const sentence of html) expect(mail.text).toContain(sentence);
    expect(mail.text).not.toContain('Farol');
  });
});

/** Board E10: the fifteen reasons and the one for a code the catalogue does not know. */
const APPROVED_REASONS = {
  LIST_BLOCKED: REASON,
  LIST_UNREACHABLE:
    'Não foi possível obter a lista da Caixa durante o dia: o site não respondeu, demorou demais ou devolveu um erro.',
  NO_ATTEMPT:
    'Nenhuma tentativa de importação foi feita neste dia útil até o horário limite: o sistema estava parado ou a importação estava desligada.',
  APPLY_FAILED:
    'Uma lista nova foi validada, mas não pôde ser aplicada ao catálogo. Nenhum imóvel foi marcado como indisponível.',
  NO_NEW_LIST:
    'A Caixa não publicou uma lista mais nova que a última aplicada até o horário limite de um dia útil.',
  UNRECOGNISED_LAYOUT: 'A lista baixada não tem o formato esperado (cabeçalho não reconhecido).',
  MISSING_COLUMNS: 'A lista baixada não tem todas as colunas esperadas.',
  NO_GENERATION_DATE: 'A lista baixada não informa a data de geração.',
  MALFORMED_CSV:
    'A lista baixada não é um CSV bem formado (aspas sem fechar ou linhas com número de colunas diferente do cabeçalho): provavelmente está corrompida ou incompleta.',
  GENERATION_DATE_IN_FUTURE: 'A data de geração da lista é posterior a amanhã, o que indica erro.',
  EMPTY_LIST: 'A lista baixada não tem imóveis.',
  TOO_MANY_ROWS_WITHOUT_CODE:
    'Muitas linhas da lista não têm o número do imóvel: a coluna do número pode ter mudado.',
  UNREADABLE_PRICES:
    'Muitas linhas da lista têm preço ou avaliação em um formato que o sistema não lê.',
  TRUNCATED_LIST:
    'A lista baixada tem bem menos imóveis que a última aplicada: provavelmente está incompleta.',
  COLLECTION_BLOCKED:
    'A lista foi aplicada, mas a Caixa bloqueou a coleta das páginas de detalhes, que parou neste dia.',
} as const;
const UNKNOWN_REASON =
  'Motivo fora do catálogo: veja os códigos abaixo e os registros da execução.';

describe('the reasons of an alert (board E10)', () => {
  it('has the approved sentence for every code, and no other', () => {
    expect(IMPORT_ALERT_TEXT.reasons).toEqual(APPROVED_REASONS);
  });

  it.each(Object.entries(APPROVED_REASONS))('says the sentence of %s', (code, sentence) => {
    const mail = render({ reason: code as keyof typeof APPROVED_REASONS });
    expect(mail.text).toContain(`\nMotivo: ${sentence}\n`);
    expect(mail.html).toContain(`<strong>Motivo:</strong> ${sentence}</p>`);
  });

  it('says so for a run whose codes are not in the catalogue', () => {
    const alert = alertContent('FAILED', '2027-01-15', ['SomeError']);
    expect(renderEmail(getImportAlertEmail(alert), SITE).text).toContain(
      `\nMotivo: ${UNKNOWN_REASON}\n`,
    );
  });
});
