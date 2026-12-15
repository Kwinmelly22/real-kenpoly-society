export type MediaPermissionRetryLabel = 'Allow Microphone' | 'Allow Camera & Microphone';

export type MediaPermissionResult =
  | {
      ok: true;
      stream: MediaStream;
    }
  | {
      ok: false;
      isPermissionDenied: boolean;
      isUnavailable: boolean;
      retryLabel: MediaPermissionRetryLabel;
      message: string;
      guidance: string;
    };

function getBrowserSettingsGuidance(kind: 'mic' | 'cam_mic'): string {
  const target = kind === 'mic' ? 'Microphone' : 'Camera and Microphone';
  if (typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent)) {
    return `On iPhone Safari, tap the aA / Website Settings button in the address bar (or iOS Settings -> Safari -> ${target}) and set ${target} to Allow, then tap retry below.`;
  }
  return `Tap the lock/tune icon next to the website address bar -> Permissions -> set ${target} to Allow, then tap retry below.`;
}

function classifyMediaError(err: unknown, kind: 'mic' | 'cam_mic'): Exclude<MediaPermissionResult, { ok: true }> {
  const retryLabel: MediaPermissionRetryLabel =
    kind === 'mic' ? 'Allow Microphone' : 'Allow Camera & Microphone';
  const errName = err instanceof Error ? err.name : '';
  const errMsg = err instanceof Error ? err.message : '';
  const lower = errMsg.toLowerCase();

  if (
    errName === 'NotAllowedError' ||
    errName === 'PermissionDeniedError' ||
    errName === 'SecurityError' ||
    lower.includes('permission') ||
    lower.includes('denied') ||
    lower.includes('not allowed')
  ) {
    return {
      ok: false,
      isPermissionDenied: true,
      isUnavailable: false,
      retryLabel,
      message:
        kind === 'mic'
          ? 'Microphone access is blocked. Tap "Allow Microphone" to continue.'
          : 'Camera and microphone access is blocked. Tap "Allow Camera & Microphone" to continue.',
      guidance: getBrowserSettingsGuidance(kind),
    };
  }

  if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
    return {
      ok: false,
      isPermissionDenied: false,
      isUnavailable: true,
      retryLabel,
      message:
        kind === 'mic'
          ? 'No microphone was detected on this device.'
          : 'No working camera or microphone was detected on this device.',
      guidance: getBrowserSettingsGuidance(kind),
    };
  }

  if (errName === 'NotReadableError' || errName === 'TrackStartError') {
    return {
      ok: false,
      isPermissionDenied: false,
      isUnavailable: false,
      retryLabel,
      message:
        kind === 'mic'
          ? 'Microphone is currently in use by another app. Close it and tap Allow Microphone.'
          : 'Camera or microphone is in use by another app. Close it and tap Allow Camera & Microphone.',
      guidance: getBrowserSettingsGuidance(kind),
    };
  }

  return {
    ok: false,
    isPermissionDenied: false,
    isUnavailable: false,
    retryLabel,
    message:
      errMsg ||
      (kind === 'mic'
        ? 'Could not access microphone. Tap Allow Microphone to try again.'
        : 'Could not access camera and microphone. Tap Allow Camera & Microphone to try again.'),
    guidance: getBrowserSettingsGuidance(kind),
  };
}

/**
 * Shared microphone-only request used by Voice Notes and Audio Calls.
 * Must ONLY be invoked directly from a user tap/click handler — never on mount.
 */
export async function requestMicrophonePermission(): Promise<MediaPermissionResult> {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      ok: false,
      isPermissionDenied: true,
      isUnavailable: false,
      retryLabel: 'Allow Microphone',
      message: 'Microphone access requires a secure HTTPS connection.',
      guidance: 'Open this site over HTTPS and tap Allow Microphone.',
    };
  }

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      isPermissionDenied: false,
      isUnavailable: true,
      retryLabel: 'Allow Microphone',
      message: 'Microphone access is not supported in this browser.',
      guidance: 'Please open this page in Safari or Chrome.',
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    return { ok: true, stream };
  } catch (err) {
    return classifyMediaError(err, 'mic');
  }
}

/**
 * Shared camera + microphone request used by Video Calls.
 * Always asks for BOTH { video: true, audio: true } together on user tap.
 */
export async function requestCameraAndMicrophonePermission(): Promise<MediaPermissionResult> {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      ok: false,
      isPermissionDenied: true,
      isUnavailable: false,
      retryLabel: 'Allow Camera & Microphone',
      message: 'Camera and microphone access requires a secure HTTPS connection.',
      guidance: 'Open this site over HTTPS and tap Allow Camera & Microphone.',
    };
  }

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      isPermissionDenied: false,
      isUnavailable: true,
      retryLabel: 'Allow Camera & Microphone',
      message: 'Camera and microphone calling is not supported in this browser.',
      guidance: 'Please open this page in Safari or Chrome.',
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    return { ok: true, stream };
  } catch (err) {
    return classifyMediaError(err, 'cam_mic');
  }
}

/**
 * Selects the safest audio recording MIME type across iPhone Safari and Android Chrome.
 */
export function getPreferredAudioRecordingMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/wav',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m));
}
