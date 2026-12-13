import { Global, Logger, Module } from '@nestjs/common';

import { MailService, mailConfigFromEnv, smtpHostOf } from './mail.service';

@Global()
@Module({
  providers: [
    {
      provide: MailService,
      useFactory: () => {
        const config = mailConfigFromEnv(process.env);
        if (config.production && !config.configured) {
          new Logger('Mail').warn(
            'SMTP_URL is not set: no email will be sent. Email verification is off; share invite links by hand.',
          );
        }
        if (config.configured) {
          // Host only: the URL carries the password.
          new Logger('Mail').log(`mail: SMTP (${smtpHostOf(config.smtpUrl) ?? 'unknown host'}), from ${config.from}`);
        }
        return new MailService(config);
      },
    },
  ],
  exports: [MailService],
})
export class MailModule {}
