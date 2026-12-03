import { formatBrasiliaDateTimeMarked } from '../../common/clock/brasilia-time.js';
import { escapeHtml } from '../../common/html/escape-html.js';

// #144: the user's name, the note and the auction's title, code and place are text somebody typed or
// the Caixa published; every one reaches the html only through escapeHtml.

export interface ReminderEmailPayload {
  userName: string;
  auctionTitle: string | null;
  auctionCode: string;
  auctionCity: string | null;
  auctionState: string | null;
  /** The round the reminder is for (BR-007-13); null for a fixed-time reminder. */
  roundLabel: string | null;
  /** The property's date the reminder counts back from, shown in Brasília time (BR-003-23); null with `roundLabel`. */
  dateAt: Date | null;
  /** The property's page on the site (BR-007-21). */
  propertyUrl: string;
  description: string | null;
  /** The instant the reminder was scheduled for; shown in Brasília time when there is no date. */
  scheduledAt: Date;
}

export const getAuctionReminderEmailTemplate = (payload: ReminderEmailPayload): string => {
  const location = escapeHtml(
    [payload.auctionCity, payload.auctionState].filter(Boolean).join(', ') || 'Local não informado',
  );

  const detailsButton = `<div style="text-align: center;">
        <a href="${escapeHtml(payload.propertyUrl)}" class="button">Ver detalhes do leilão</a>
      </div>`;

  // BR-007-21: the round and its date, not the send time; a fixed-time reminder has only its time.
  const dateLine = payload.dateAt
    ? `<strong>${escapeHtml(payload.roundLabel ?? 'Data')}:</strong> ${formatBrasiliaDateTimeMarked(payload.dateAt)}`
    : `<strong>Lembrete para:</strong> ${formatBrasiliaDateTimeMarked(payload.scheduledAt)}`;

  const descriptionSection = payload.description
    ? `<div class="note">
        <strong>Sua anotação:</strong>
        <p>${escapeHtml(payload.description)}</p>
      </div>`
    : '';

  return `
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #333;
      margin: 0;
      padding: 0;
      background-color: #f5f5f5;
    }
    .container {
      max-width: 600px;
      margin: 0 auto;
      padding: 40px 20px;
    }
    .card {
      background: white;
      border-radius: 8px;
      padding: 40px;
      box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
    }
    h2 {
      color: #1976d2;
      margin-top: 0;
    }
    .auction-info {
      background: #f5f5f5;
      border-radius: 8px;
      padding: 20px;
      margin: 20px 0;
    }
    .auction-info h3 {
      margin-top: 0;
      color: #333;
    }
    .auction-detail {
      margin: 8px 0;
    }
    .auction-detail strong {
      color: #666;
    }
    .button {
      display: inline-block;
      padding: 14px 28px;
      background-color: #1976d2;
      color: white !important;
      text-decoration: none;
      border-radius: 6px;
      margin: 24px 0;
      font-weight: 500;
    }
    .note {
      background: #fff3e0;
      border-left: 4px solid #f57c00;
      padding: 16px;
      margin: 20px 0;
      border-radius: 0 8px 8px 0;
    }
    .note p {
      margin: 8px 0 0 0;
    }
    .footer {
      margin-top: 32px;
      padding-top: 20px;
      border-top: 1px solid #eee;
      font-size: 13px;
      color: #666;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="card">
      <h2>Lembrete de leilão</h2>
      <p>Olá, <strong>${escapeHtml(payload.userName)}</strong>!</p>
      <p>Este é um lembrete sobre um leilão que você marcou para acompanhar:</p>

      <div class="auction-info">
        <h3>${escapeHtml(payload.auctionTitle || payload.auctionCode)}</h3>
        <p class="auction-detail"><strong>Código:</strong> ${escapeHtml(payload.auctionCode)}</p>
        <p class="auction-detail"><strong>Local:</strong> ${location}</p>
        <p class="auction-detail">${dateLine}</p>
      </div>

      ${descriptionSection}

      ${detailsButton}

      <div class="footer">
        <p>Você recebeu este e-mail porque configurou um lembrete no Farol dos Leilões.</p>
        <p>Este e-mail foi enviado automaticamente, por favor não responda.</p>
      </div>
    </div>
  </div>
</body>
</html>
`;
};
