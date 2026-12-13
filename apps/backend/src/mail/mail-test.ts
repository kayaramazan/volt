// Sends one test message through the configured mail transport and prints
// the provider's answer. Run on the server:
//
//   docker compose -f docker-compose.prod.yml exec backend node dist/mail/mail-test.js you@example.com
//
// Exit code 0 = the provider accepted the message.
import { MailService, mailConfigFromEnv, smtpHostOf } from './mail.service';

async function main(): Promise<number> {
  const to = process.argv[2];
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    console.error('Usage: node dist/mail/mail-test.js <address>');
    return 2;
  }
  let config;
  try {
    config = mailConfigFromEnv(process.env);
  } catch (e) {
    console.error(`Mail settings are wrong: ${(e as Error).message}`);
    return 1;
  }
  if (!config.configured) {
    console.error('SMTP_URL is not set: the server sends no mail.');
    return 1;
  }
  console.log(`Sending through ${smtpHostOf(config.smtpUrl) ?? 'unknown host'} as ${config.from} ...`);
  try {
    await new MailService(config).sendTest(to);
    console.log('Accepted by the mail server. Check the inbox (and the spam folder).');
    return 0;
  } catch (e) {
    const err = e as Error & { code?: string; responseCode?: number; response?: string };
    console.error(`Failed: ${err.code ?? 'error'}${err.responseCode ? ` ${err.responseCode}` : ''} ${err.response ?? err.message}`);
    return 1;
  }
}

void main().then((code) => process.exit(code));
