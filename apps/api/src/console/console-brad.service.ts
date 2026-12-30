import { Injectable } from '@nestjs/common';
import { PreconditionFailedError } from '@scaleos/shared';
import { askGemini } from '../brad/brad-gemini';
import { ConsoleControlsService } from './console-controls.service';

/** Super-admin Brad. Sees owner-console account data only, never customer content. */
@Injectable()
export class ConsoleBradService {
  private key: string | null = null;

  constructor(private readonly controls: ConsoleControlsService) {}

  status() {
    return { keySet: Boolean(this.key), keyHint: this.key ? this.key.slice(-4) : null };
  }

  saveKey(key: string) {
    this.key = key;
    return this.status();
  }

  clearKey() {
    this.key = null;
    return this.status();
  }

  async chat(message: string) {
    if (!this.key) throw new PreconditionFailedError('Add your Google Gemini key to talk to Brad.');
    const [workspaces, features, plans] = await Promise.all([
      this.controls.listWorkspaces({ page: 1, pageSize: 8 }),
      this.controls.listFeatures(),
      this.controls.listPlans(),
    ]);
    const parts = await askGemini(
      this.key,
      "You are Brad, the Super admin assistant for ScaleOs. Address the user as 'sir'. " +
        'You can see workspace account summaries, plans and feature switches. You cannot see customer content. ' +
        'Answer briefly. Never invent records.',
      [
        {
          role: 'user',
          parts: [
            {
              text:
                `${message}\n\nOwner console snapshot: ` +
                JSON.stringify({ workspaces, features, plans }).slice(0, 12000),
            },
          ],
        },
      ],
      [],
    );
    const reply =
      parts
        .map((part) => part.text ?? '')
        .join('')
        .trim() || 'I could not work that out, sir.';
    return { reply };
  }
}
