import { describe, expect, it } from 'vitest';
import { readSpeech } from './brad-listen';

describe('brad-listen', () => {
  it('reads interim and final speech segments', () => {
    const out = readSpeech({
      resultIndex: 0,
      results: [
        Object.assign([{ transcript: 'hello' }], { isFinal: true }),
        Object.assign([{ transcript: 'brad' }], { isFinal: false }),
      ],
    });
    expect(out).toEqual({ interim: 'brad', finalText: 'hello' });
  });

  it('ignores empty transcripts and respects resultIndex', () => {
    const out = readSpeech({
      resultIndex: 1,
      results: [
        Object.assign([{ transcript: 'ignored' }], { isFinal: true }),
        Object.assign([{ transcript: '   ' }], { isFinal: false }),
        Object.assign([{ transcript: 'open invoices' }], { isFinal: true }),
      ],
    });
    expect(out).toEqual({ interim: '', finalText: 'open invoices' });
  });
});
