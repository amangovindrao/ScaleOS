export interface MailProviderPreset {
  id: string;
  name: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  hint: string;
}

export const MAIL_PROVIDERS: MailProviderPreset[] = [
  {
    id: 'gmail',
    name: 'Google Gmail',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    hint: 'Turn on IMAP in Gmail, then use a 16-character Google app password. Your normal Google password will not work.',
  },
  {
    id: 'outlook',
    name: 'Outlook / Microsoft 365',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    hint: 'Enable IMAP for the mailbox. Use an app password if Microsoft asks for one.',
  },
  {
    id: 'hostinger',
    name: 'Hostinger',
    imapHost: 'imap.hostinger.com',
    imapPort: 993,
    smtpHost: 'smtp.hostinger.com',
    smtpPort: 465,
    hint: 'Use the mailbox email and password from Hostinger.',
  },
  {
    id: 'godaddy',
    name: 'GoDaddy',
    imapHost: 'imap.secureserver.net',
    imapPort: 993,
    smtpHost: 'smtpout.secureserver.net',
    smtpPort: 465,
    hint: 'Use the professional mailbox email and password from GoDaddy.',
  },
  {
    id: 'yahoo',
    name: 'Yahoo Mail',
    imapHost: 'imap.mail.yahoo.com',
    imapPort: 993,
    smtpHost: 'smtp.mail.yahoo.com',
    smtpPort: 465,
    hint: 'Use a Yahoo app password.',
  },
  {
    id: 'custom',
    name: 'Other provider',
    imapHost: '',
    imapPort: 993,
    smtpHost: '',
    smtpPort: 465,
    hint: 'Enter the IMAP and SMTP hosts from your mail provider.',
  },
];

export function providerById(id: string) {
  return MAIL_PROVIDERS.find((item) => item.id === id) ?? MAIL_PROVIDERS[MAIL_PROVIDERS.length - 1]!;
}
