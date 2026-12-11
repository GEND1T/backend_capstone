import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/**
 * Sends transactional email through the Resend HTTP API.
 * Without RESEND_API_KEY the code is only logged, so local dev needs no SMTP setup.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(private readonly configService: ConfigService) {}

  async sendEmailOtp(to: string, code: string): Promise<void> {
    const apiKey = this.configService.get<string>('RESEND_API_KEY');
    if (!apiKey) {
      this.logger.warn(`[DEV] Kode OTP untuk ${to}: ${code}`);
      return;
    }

    await axios.post(
      RESEND_ENDPOINT,
      {
        from: this.configService.get<string>('MAIL_FROM', 'onboarding@resend.dev'),
        to,
        subject: 'Kode Verifikasi Email OBD-II',
        html: `<p>Kode verifikasi kamu: <b>${code}</b></p><p>Kode berlaku 5 menit. Abaikan email ini jika kamu tidak mendaftar.</p>`,
      },
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        timeout: 10_000,
      },
    );
  }
}
