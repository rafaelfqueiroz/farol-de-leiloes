# ADR-008 — E-mail is built in this repository and sent through Amazon SES over SMTP

**Status:** Accepted (2026-12-22), owner decision
**Date:** 2026-12-22
**Related:** SPEC-008, SC-14, SC-16, SC-30, AR-10, ADR-004, #8, #181

## Context

SPEC-008 adds e-mails that go to many accounts (reminders, then digests) to the account and support e-mails the product already sends over SMTP. The sender had not been chosen (SECURITY.md listed "SMTP provider, TBD"), and SC-30 asks that a subprocessor be in the SECURITY.md table and the privacy policy before it receives data. Two things needed deciding: who owns the content of an e-mail, and who sends it.

## Options

1. **A third-party notification service that hosts the templates.** The wording and layout would live and change outside this repository, outside review and tests, and the service would be one more subprocessor holding content.
2. **Another e-mail provider.** Amazon SES was chosen over it on cost, on sending from São Paulo and because it works with the existing SMTP transport.
3. **The SES API instead of SMTP.** It gives typed errors and tighter IAM permissions, but adds the AWS SDK and a second sending path. Its main gain, no stored secret thanks to IAM roles, does not apply to a server outside AWS.
4. **Amazon SES over SMTP** (chosen). One Nodemailer path, no AWS SDK, and the same code in tests and against any SMTP server.

## Decision

- **E-mail templates stay in this repository.** The system builds each e-mail and hands the finished message to a sender. No provider hosts or edits content.
- **The sender is Amazon SES, used over SMTP, in South America (São Paulo), `sa-east-1`.** It sits behind the `Mailer` port (AR-10), so changing the sender changes the adapter and its settings, not the messages.
- Message tags sent to SES carry the message type only, never an address or the id of a person.
- SMS and WhatsApp are decided later.

## Consequences

- **SES replaces the `Message-ID`** we set, so a mail client cannot drop a repeated e-mail by it. Our claim in the database is the only guard against a repeat, and a rare one after a crash is possible. The id SES returns when it accepts a message is what its bounce reports refer to: store it as received.
- **There is a sending rate limit** and a daily quota. The application limits its own rate, treats a rate refusal as temporary and retries, stops a digest run on a daily-quota refusal without marking anyone as sent, and must not let account e-mails queue behind a batch.
- **"Sent" means accepted by SES, not delivered.** The delivery log records that SES took the message.
- **SES keeps a suppression list.** It accepts a message to an address on it and does not send it, so the application sees a success. The list holds addresses until someone removes them, and the account purge does not reach it.
- **Everything depends on one AWS account.** A sending pause stops every e-mail, confirmation and password recovery included. Bounce and complaint rates have to be watched.
- **There is an SMTP secret to rotate.** It is an IAM user's SMTP credential, stored like the other production secrets (ADR-004).
- Running it: [email-sending.md](../runbooks/email-sending.md). Disclosure: SECURITY.md §9 and a new privacy-policy version, approved and published before SES receives production data (SC-30).
