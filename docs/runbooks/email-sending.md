# E-mail sending (Amazon SES)

**Use when:** e-mails are not arriving, the logs show refusals from the sender, AWS says the account is under review or sending is paused, the SMTP credentials must be rotated, or SES is being set up for the first time.

**Governs:** [ADR-008](../adr/008-email-through-amazon-ses.md), SECURITY SC-14, SC-15, SC-16, SC-30. A support request's e-mails have their own queue: [support-mail.md](support-mail.md).

Everything in SES is in **South America (São Paulo), `sa-east-1`**: check the region in the console before reading or changing anything. **Agents never create the account, the DNS records or the credentials; the owner does.**

## Do not

- Do not copy an address, a subject or a message body into an issue, a PR, a log line or an AI tool (SC-15, SC-32). Bounce and complaint reports contain addresses.
- Do not remove addresses from the suppression list in bulk to "make e-mails arrive". Sending to dead addresses or to people who complained is what gets an account paused.
- Do not read "sent" in the delivery log as "delivered". It means SES accepted the message.

## Known gaps

- Bounces and complaints are not recorded by the application: they reach the owner by e-mail from SNS.
- The default production quotas, and the exact rates at which AWS reviews or pauses an account, are not confirmed. Read the current quota and account status in the SES console.
- The daily digest is built and stays off (`DIGEST_ENABLED`; [daily-digest.md](daily-digest.md) says what it waits for). The application's own rate limit, its retries, `MAIL_CONFIGURATION_SET` and `MAIL_MAX_PER_SECOND` are in place (the mail port).

## Where a reply goes

The automatic e-mails (the confirmation of the address, password recovery, payment failed, reminder, daily digest, import alert) name no `Reply-To` and take no answer:

- `EMAIL_FROM` is a no-reply address (`no-reply@…`) on the verified domain: nobody reads it, and what somebody sends there does not reach the support.
- `SUPPORT_EMAIL` is printed in the confirmation, password-recovery, payment-failed, ownership-request and reminder e-mails as the address to write to, so it must be a mailbox that receives.
- The ownership-request e-mail prints the name of the owner who asks to another person. A name with a link, an address or a phone number is printed as "O titular" (SPEC-011 BR-011-39).

The two support e-mails do name one: the confirmation of a request replies to `SUPPORT_EMAIL`, and the notice to that mailbox replies to the requester.

To check after a deploy: ask for a confirmation or password-recovery e-mail on your own account. It comes from the no-reply address, prints the support address and has no `Reply-To` in the original message. Send a message to the printed address and check that it arrives.

## Samples, and the check in real mail programs

The samples are the e-mails on the layout: the confirmation of the address, password recovery (also as sent to an address not confirmed, which greets without the name), the two support e-mails, payment failed, the reminder, the daily digest (a full one and one with a single property) and the four import alerts. They carry no `Reply-To` header, also the two support ones: the application adds theirs when it sends. The reminder and the digest carry the two one-click unsubscribe headers, with a link that leads nowhere. The support address they print is fictitious.

**When:** after a change to the e-mail layout or to an e-mail on it, and **before the daily digest and the reminder job are switched on** ([daily-digest.md](daily-digest.md)). The owner does it: it uses real mailboxes and the SMTP credentials.

1. Write the samples, from `backend/`. `--from` must be an address of the verified domain and `--to` your own mailbox; without them the addresses are fictitious, which is enough to look at a file. With real addresses, give `--out` a folder outside the repository: the files hold the addresses (SC-15).

   ```bash
   npm run email:samples -- --out <folder> --from <sender> --to <your address>
   ```

2. Open a file in Apple Mail (double-click it) for a first look. Nothing has been sent.
3. Send each sample through the real sender to a Gmail and to an Apple Mail account. `curl` asks for the SMTP password, so it stays out of the shell history:

   ```bash
   curl --ssl-reqd --url "smtp://<SMTP host>:587" --user "<SMTP user>" \
     --mail-from <sender> --mail-rcpt <your address> --upload-file <folder>/<file>.eml
   ```

4. In **Gmail and Apple Mail, light and dark, phone and computer**: readable, links right, nothing cut. Apple Mail shows the site's dark colours; Gmail recolours on its own, so check that everything stays readable.
5. For the reminder and the digest: open the received message's source and check that DKIM passes for the domain and that the signature's `h=` list holds both `List-Unsubscribe` and `List-Unsubscribe-Post`. It counts only when sent through Amazon SES.
6. Delete the files.

## Refusals in the logs

| Answer from SES                                            | What it means                                                                       | What to do                                                                                                            |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `454 Throttling failure: Maximum sending rate exceeded`    | More messages per second than the account allows                                    | Temporary. If it keeps happening, lower `MAIL_MAX_PER_SECOND` below the account's rate, or ask AWS for a higher quota |
| `454 Throttling failure: Daily message quota exceeded`     | The 24-hour quota is used up                                                        | Wait, or ask AWS for a higher quota. Check what sent so much before raising it                                        |
| `535 Authentication Credentials Invalid`                   | Wrong, deleted or other-region SMTP credentials                                     | Check the settings, then rotate (below)                                                                               |
| `554 Message rejected: Email address is not verified`      | `EMAIL_FROM` is outside the verified domain, or the account is still in the sandbox | Check the domain identity and production access                                                                       |
| `554 Access denied: User ... is not authorized to perform` | The IAM user lost its permission to send                                            | Restore the permission, or rotate                                                                                     |

After the cause is fixed, check what did not go: support e-mails retry and then give up ([support-mail.md](support-mail.md)); a reminder is marked failed after `REMINDERS_MAX_ATTEMPTS`; a person can ask again for a confirmation or password-recovery e-mail.

## Bounce and complaint rates

AWS advises keeping the **bounce rate below 2%** and the **complaint rate below 0.1%**. Read them on the reputation metrics page of the SES console. Well above those, AWS puts the account **under review** (it can still send, and the cause must be fixed within the period) and may then **pause sending** ([AWS review process](https://docs.aws.amazon.com/ses/latest/dg/faqs-enforcement.html)). The notice goes to the AWS account's e-mail address.

### Sending is paused

1. **Confirm it:** the account dashboard in the SES console shows the status as paused.
2. **Stop using up retries.** Set `REMINDERS_ENABLED` and `SUPPORT_MAIL_JOB_ENABLED` to false, keep the digest off, and redeploy ([deploy-and-rollback.md](deploy-and-rollback.md)). A reminder for a property date that passes meanwhile is marked failed when the job is turned on again. Confirmation and recovery e-mails do not work while paused: tell whoever answers the support mailbox.
3. **Find the cause:** the SNS reports and the reputation metrics. Typical ones are many dead addresses, complaints about one type of e-mail, or a loop that sent far too much.
4. **Fix it**, then reply to the support case AWS opened (console → Support Center) saying what happened, what changed and why it will not recur.
5. When the status is healthy again, turn the flags back on, redeploy and send one test e-mail.

Do not leave a pause open: after 90 days SES deletes the account's suppression list.

## Removing an address from the suppression list

SES adds an address after a hard bounce or a complaint. It then accepts messages to it, sends nothing and still counts them against the daily quota.

1. Do it only for one person who asks for their e-mails, after the reason is gone (the mailbox exists again, or they confirm they want the e-mails despite an earlier complaint).
2. SES console → Configuration → **Suppression list** → remove the address. The CLI equivalent is `aws sesv2 delete-suppressed-destination --email-address <address> --region sa-east-1`; it needs the exact letter case stored in the list, and leaves the address in the shell history.
3. Send one e-mail they asked for and check that it arrives. If it bounces, it goes back on the list: do not remove it again until the mailbox is fixed.

## Rotating the SMTP credentials

Rotate after any suspected exposure and when someone who had access leaves. SMTP credentials belong to one region.

1. SES console → SMTP settings → **Create SMTP credentials** (an IAM user). Do not use the "Mail Manager" credentials the AWS documentation recommends: they carry a fixed monthly charge.
2. Set them from your own machine; both commands prompt, so nothing stays in the shell history:

   ```bash
   gh variable set SMTP_USER --env deploy-production
   gh secret set SMTP_PASS --env deploy-production
   ```

3. Redeploy (re-run the latest successful `deploy.yml` run) and send one e-mail to yourself.
4. Delete the old IAM user in the IAM console. **If the old secret leaked, delete it first**: e-mail stops until the redeploy, which is better than someone else sending as the product. Then check the sending statistics for messages the product did not send.

A rollback restores the configuration the previous release ran with, so redeploy after a rollback that crosses a rotation (ADR-004).

## One-time setup (owner)

1. Create the AWS account, protect the root user with MFA and set a billing alert. Select `sa-east-1` for every step below.
2. In SES, create a **domain identity** for the sending domain, with Easy DKIM.
3. At the DNS host, add the records SES shows:
   - three **CNAME** records (DKIM);
   - for a custom MAIL FROM subdomain, one **MX** and one **TXT** (SPF);
   - one **TXT** at `_dmarc` (DMARC), starting in report-only mode.
4. Keep the account **suppression list** on (the default). Create a **configuration set**, and an SNS topic that e-mails you its bounce and complaint events.
5. Request **production access**: mail type transactional, the website, how people opt in, how bounces and complaints are handled. A first answer takes up to about four days. Until then (the sandbox) the limits are 200 e-mails a day, one per second, and only to verified addresses.
6. Create the **SMTP credentials through IAM** (not "Mail Manager", as above).
7. Check the pricing plan: pay per use is about US$ 0.10 per 1,000 e-mails; a new account may start on a bundled plan, which can be cancelled.
8. **Wait until a privacy-policy version that names Amazon SES is in force** (`privacy` 0.3, from 30/12/2026) (SC-30, [legal-validation.md](legal-validation.md)). Only then set the production settings in `deploy-production`: `SMTP_HOST` (the SES SMTP endpoint of SC-14), `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `SUPPORT_EMAIL` and the other `SMTP_*` settings (names and meanings in `backend/.env.example`), plus `MAIL_CONFIGURATION_SET` and `MAIL_MAX_PER_SECOND` once the release reads them; what `EMAIL_FROM` and `SUPPORT_EMAIL` must be is in [Where a reply goes](#where-a-reply-goes). Leave the digest off.
9. After one real test of each e-mail, revoke the credentials of the previous SMTP service, if there is one.
