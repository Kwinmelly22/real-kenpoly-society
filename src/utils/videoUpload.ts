import { handleSupabaseApiRequest } from '../lib/supabaseApi';

export const MIN_VIDEO_DURATION_SECONDS = 1;
export const MAX_VIDEO_DURATION_SECONDS = 30;
export const MAX_VIDEO_FILE_BYTES = 35 * 1024 * 1024;

export type VideoInspectResult =
  | {
      ok: true;
      objectUrl: string;
      durationSeconds: number;
    }
  | {
      ok: false;
      error: string;
    };

export function formatVideoDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '0:00';
  }
  const whole = Math.max(1, Math.round(seconds));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function inspectVideoFile(file: File): Promise<VideoInspectResult> {
  if (!file.type.startsWith('video/')) {
    return Promise.resolve({
      ok: false,
      error: 'Please select a valid video file (MP4, WebM, MOV).',
    });
  }

  if (file.size > MAX_VIDEO_FILE_BYTES) {
    return Promise.resolve({
      ok: false,
      error: 'Video file is too large. Max size is 35MB.',
    });
  }

  const objectUrl = URL.createObjectURL(file);

  return new Promise<VideoInspectResult>((resolve) => {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    let settled = false;

    const finish = (result: VideoInspectResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.removeAttribute('src');
      probe.load();
      if (!result.ok) {
        URL.revokeObjectURL(objectUrl);
      }
      resolve(result);
    };

    const timer = window.setTimeout(() => {
      finish({
        ok: false,
        error: 'Could not read video duration. Please choose another MP4, WebM, or MOV video.',
      });
    }, 6000);

    probe.onloadedmetadata = () => {
      const dur = Number.isFinite(probe.duration) ? probe.duration : 0;
      if (dur <= 0) {
        finish({
          ok: false,
          error: 'Could not read video length. Please try another video.',
        });
        return;
      }
      if (dur > MAX_VIDEO_DURATION_SECONDS + 0.05) {
        finish({
          ok: false,
          error: 'Video too long. Max is 30 seconds',
        });
        return;
      }
      if (dur < MIN_VIDEO_DURATION_SECONDS) {
        finish({
          ok: false,
          error: 'Video too short. Minimum is 1 second.',
        });
        return;
      }

      finish({
        ok: true,
        objectUrl,
        durationSeconds: Math.min(
          MAX_VIDEO_DURATION_SECONDS,
          Math.max(MIN_VIDEO_DURATION_SECONDS, Math.round(dur)),
        ),
      });
    };

    probe.onerror = () => {
      finish({
        ok: false,
        error: 'Unsupported or unreadable video file.',
      });
    };

    probe.src = objectUrl;
  });
}

export interface UploadProgressResponse<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T;
}

export async function uploadFormDataWithProgress<T = Record<string, unknown>>(params: {
  url: string;
  token: string;
  formData: FormData;
  method?: 'POST' | 'PATCH' | 'PUT';
  onProgress?: (percent: number) => void;
}): Promise<UploadProgressResponse<T>> {
  const { url, token, formData, method = 'POST', onProgress } = params;

  if (url.startsWith('/api/')) {
    let pct = 12;
    onProgress?.(pct);
    const interval = window.setInterval(() => {
      pct = Math.min(88, pct + 11);
      onProgress?.(pct);
    }, 350);

    try {
      const res = await handleSupabaseApiRequest(url, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      onProgress?.(100);
      const parsed = await res.json().catch(() => ({}));
      return {
        ok: res.ok,
        status: res.status,
        data: parsed as T,
      };
    } finally {
      window.clearInterval(interval);
    }
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    if (onProgress) {
      onProgress(0);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const pct = Math.min(99, Math.max(1, Math.round((event.loaded / event.total) * 100)));
          onProgress(pct);
        }
      };
    }

    xhr.onload = () => {
      onProgress?.(100);
      let parsed: unknown = {};
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        parsed = {};
      }
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        data: parsed as T,
      });
    };

    xhr.onerror = () => {
      reject(new Error('Network error'));
    };

    xhr.onabort = () => {
      reject(new Error('Upload cancelled'));
    };

    xhr.send(formData);
  });
}
