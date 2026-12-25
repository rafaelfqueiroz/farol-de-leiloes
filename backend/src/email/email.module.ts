import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Sleeper, SystemSleeper } from '../common/clock/sleeper.js';
import { CommonModule } from '../common/common.module.js';
import { EmailService } from './email.service.js';
import { Mailer } from './mailer.js';
import { SmtpMailer } from './smtp-mailer.js';

@Module({
  imports: [ConfigModule, CommonModule],
  // One SmtpMailer for the process, so there is one send rate (SPEC-008, #8).
  providers: [
    EmailService,
    { provide: Mailer, useClass: SmtpMailer },
    { provide: Sleeper, useClass: SystemSleeper },
  ],
  exports: [EmailService],
})
export class EmailModule {}
