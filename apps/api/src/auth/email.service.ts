import { Injectable } from '@nestjs/common';
import { getAuthConfig, isEmailDeliveryUsable } from './auth-config';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailDeliveryResult {
  delivered: boolean;
  status: 'sent' | 'not_configured' | 'failed';
  message: string;
}

@Injectable()
export class EmailService {
  isConfigured(): boolean {
    return isEmailDeliveryUsable();
  }

  async send(message: EmailMessage): Promise<EmailDeliveryResult> {
    const config = getAuthConfig();
    if (!isEmailDeliveryUsable(config) || !config.emailApiKey || !config.emailFrom) {
      return {
        delivered: false,
        status: 'not_configured',
        message:
          'Email delivery is not configured. Set EMAIL_PROVIDER=resend, RESEND_API_KEY and EMAIL_FROM to enable email sending.',
      };
    }
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.emailApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: config.emailFrom,
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
        }),
      });
      if (!response.ok) {
        return {
          delivered: false,
          status: 'failed',
          message: 'The email provider rejected the message. Check the provider configuration.',
        };
      }
      return { delivered: true, status: 'sent', message: 'Email sent.' };
    } catch {
      return {
        delivered: false,
        status: 'failed',
        message: 'The email provider could not be reached. Try again shortly.',
      };
    }
  }
}
