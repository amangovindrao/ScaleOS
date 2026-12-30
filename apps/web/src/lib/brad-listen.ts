export type SpeechRecognizer = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
};

export function createRecognizer(): SpeechRecognizer | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognizer;
    webkitSpeechRecognition?: new () => SpeechRecognizer;
  };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export async function unlockMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) return;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());
}

export async function microphoneState(): Promise<PermissionState | 'unknown'> {
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' });
    return status?.state ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export function readSpeech(event: {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}) {
  let interim = '';
  let finalText = '';
  for (let i = event.resultIndex; i < event.results.length; i += 1) {
    const piece = event.results[i];
    const said = piece?.[0]?.transcript?.trim() ?? '';
    if (!said) continue;
    if (piece?.isFinal) finalText += `${said} `;
    else interim += `${said} `;
  }
  return { interim: interim.trim(), finalText: finalText.trim() };
}
