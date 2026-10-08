import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';

export type MailMessage = {
  to: string;
  subject: string;
  html: string;
  text?: string;
};

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(private readonly config: ConfigService) {
    this.from = config.getOrThrow<string>('MAIL_FROM');
    this.transporter = createTransport({
      host: config.getOrThrow<string>('MAIL_HOST'),
      port: config.getOrThrow<number>('MAIL_PORT'),
      secure: false,
    });
  }

  async send(message: MailMessage) {
    try {
      await this.transporter.sendMail({
        from: this.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
      });
    } catch (error) {
      this.logger.error(`Failed to send mail to ${message.to}`, error);
      throw error;
    }
  }

  verifyEmail(to: string, link: string) {
    return this.send({
      to,
      subject: 'Verify your email',
      html: `<p>Confirm your email by opening:</p><p><a href="${link}">${link}</a></p>`,
      text: `Confirm your email: ${link}`,
    });
  }

  resetPassword(to: string, link: string) {
    return this.send({
      to,
      subject: 'Reset your password',
      html: `<p>Reset your password:</p><p><a href="${link}">${link}</a></p>`,
      text: `Reset your password: ${link}`,
    });
  }

  confirmDeletion(to: string, link: string) {
    return this.send({
      to,
      subject: 'Confirm account deletion',
      html: `<p>Confirm account deletion:</p><p><a href="${link}">${link}</a></p>`,
      text: `Confirm account deletion: ${link}`,
    });
  }

  deletionScheduled(to: string, cancelLink: string, purgeAt: Date) {
    return this.send({
      to,
      subject: 'Account scheduled for deletion',
      html: `<p>Your account is scheduled for permanent deletion on <strong>${purgeAt.toISOString()}</strong>.</p>
        <p>To cancel, open:</p><p><a href="${cancelLink}">${cancelLink}</a></p>`,
      text: `Account scheduled for deletion on ${purgeAt.toISOString()}. Cancel: ${cancelLink}`,
    });
  }
}
