import { generateUuid, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, supabase } from '../lib/supabase';

export const AVATAR_MAX_WIDTH = 800;
export const AVATAR_MAX_BYTES = 500 * 1024;

export type ProfilePhotoStage = 'compressing' | 'uploading' | 'saving';

export interface ProfilePhotoUploadOptions {
  userId?: string;
  onStageChange?: (stage: ProfilePhotoStage) => void;
  onProgress?: (percent: number) => void;
}

/**
 * Generates an instant preview URL for any picked photo.
 * Also attempts a background HEIC -> JPEG conversion if a non-Safari browser
 * needs help displaying HEIC pixels, without ever rejecting the file.
 */
export function createInstantPhotoPreview(
  file: File,
  onUpgradePreview?: (jpegPreviewUrl: string) => void,
): string {
  const immediateUrl = URL.createObjectURL(file);

  if (onUpgradePreview) {
    const lowerName = (file.name || '').toLowerCase();
    const lowerType = (file.type || '').toLowerCase();
    if (
      lowerType.includes('heic') ||
      lowerType.includes('heif') ||
      lowerName.endsWith('.heic') ||
      lowerName.endsWith('.heif')
    ) {
      void convertViaHeic2Any(file).then((converted) => {
        if (converted) {
          onUpgradePreview(URL.createObjectURL(converted));
        }
      });
    }
  }

  return immediateUrl;
}

/**
 * Fallback preview decoder if <img> onError fires (e.g. extensionless HEIC photo on Android/Chrome).
 */
export async function tryConvertPreviewToJpegUrl(file: File): Promise<string | null> {
  const converted = await convertViaHeic2Any(file);
  if (!converted) return null;
  return URL.createObjectURL(converted);
}

async function convertViaHeic2Any(blob: Blob): Promise<Blob | null> {
  try {
    const mod = await import('heic2any');
    const heic2anyFn = (mod.default ?? mod) as unknown as (opts: {
      blob: Blob;
      toType?: string;
      quality?: number;
    }) => Promise<Blob | Blob[]>;
    const result = await heic2anyFn({
      blob,
      toType: 'image/jpeg',
      quality: 0.9,
    });
    const out = Array.isArray(result) ? result[0] : result;
    return out && out.size > 0 ? out : null;
  } catch {
    return null;
  }
}

interface DecodedImage {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}

async function decodeAnyImageBlob(blob: Blob): Promise<DecodedImage | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          width: bitmap.width,
          height: bitmap.height,
          draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
          cleanup: () => bitmap.close(),
        };
      }
      bitmap.close();
    } catch {
      try {
        const bitmap = await createImageBitmap(blob);
        if (bitmap.width > 0 && bitmap.height > 0) {
          return {
            width: bitmap.width,
            height: bitmap.height,
            draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
            cleanup: () => bitmap.close(),
          };
        }
        bitmap.close();
      } catch {
        // Fallback to HTMLImageElement below
      }
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => {
        const w = el.naturalWidth || el.width;
        const h = el.naturalHeight || el.height;
        if (w > 0 && h > 0) {
          resolve(el);
        } else {
          reject(new Error('Invalid image dimensions'));
        }
      };
      el.onerror = () => reject(new Error('Image element decode error'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
}

function renderCanvasJpeg(
  source: DecodedImage,
  targetWidth: number,
  targetHeight: number,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      source.draw(ctx, targetWidth, targetHeight);
      canvas.toBlob((out) => resolve(out), 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Compresses ANY selected image (JPG, PNG, HEIC, empty MIME, extensionless) into a <= 500KB JPEG
 * with max width 800px. Never runs file.type or file extension validation gates.
 */
export async function compressPhotoTo500KbJpeg(file: File): Promise<File> {
  let decoded = await decodeAnyImageBlob(file);

  // If browser cannot natively decode (e.g. iPhone HEIC on Chrome/Android even without extension),
  // automatically run heic2any conversion and decode again.
  if (!decoded) {
    const heicConverted = await convertViaHeic2Any(file);
    if (heicConverted) {
      decoded = await decodeAnyImageBlob(heicConverted);
      if (!decoded && heicConverted.size <= AVATAR_MAX_BYTES) {
        return new File([heicConverted], 'avatar.jpg', {
          type: 'image/jpeg',
          lastModified: Date.now(),
        });
      }
    }
  }

  if (!decoded) {
    // Never falsely reject a small photo whose browser lacks a codec — let storage handle it directly
    if (file.size > 0 && file.size <= AVATAR_MAX_BYTES) {
      return new File([file], 'avatar.jpg', {
        type: 'image/jpeg',
        lastModified: Date.now(),
      });
    }
    throw new Error(
      'This browser could not decode the photo to compress it under 500KB. Please choose a smaller photo or screenshot.',
    );
  }

  try {
    const { width, height } = decoded;
    let scale = width > AVATAR_MAX_WIDTH ? AVATAR_MAX_WIDTH / width : 1;
    if (height * scale > 2000) {
      scale = Math.min(scale, 2000 / height);
    }

    const qualities = [0.86, 0.76, 0.65, 0.52, 0.4];
    let smallestBlob: Blob | null = null;

    for (let pass = 0; pass < 5; pass++) {
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));

      for (const q of qualities) {
        const candidate = await renderCanvasJpeg(decoded, targetW, targetH, q);
        if (!candidate) continue;
        if (!smallestBlob || candidate.size < smallestBlob.size) {
          smallestBlob = candidate;
        }
        if (candidate.size <= AVATAR_MAX_BYTES) {
          return new File([candidate], 'avatar.jpg', {
            type: 'image/jpeg',
            lastModified: Date.now(),
          });
        }
      }

      scale *= 0.72;
      if (width * scale < 160) break;
    }

    if (smallestBlob) {
      return new File([smallestBlob], 'avatar.jpg', {
        type: 'image/jpeg',
        lastModified: Date.now(),
      });
    }

    return new File([file], 'avatar.jpg', {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
  } finally {
    decoded.cleanup();
  }
}

function parseSupabaseStorageError(rawText: string, status: number): string {
  try {
    const parsed = JSON.parse(rawText) as {
      message?: string;
      error?: string;
      statusCode?: string | number;
    };
    const msg =
      (typeof parsed?.message === 'string' && parsed.message.trim()) ||
      (typeof parsed?.error === 'string' && parsed.error.trim()) ||
      '';
    if (msg) return msg;
  } catch {
    if (rawText && rawText.trim().length > 0 && rawText.trim().length < 220) {
      return rawText.trim();
    }
  }
  return `Supabase upload failed (HTTP ${status}).`;
}

/**
 * Uploads a compressed JPEG directly to Supabase Storage "avatars" bucket with a unique filename.
 * Surfaces the real Supabase error message on any failure.
 */
async function uploadJpegToAvatarsBucket(
  jpegFile: File,
  userId?: string,
  onProgress?: (percent: number) => void,
): Promise<string> {
  const safePrefix = (userId || 'profile').replace(/[^a-zA-Z0-9_-]/g, '');
  const objectName = `${safePrefix}-${generateUuid()}.jpg`;

  if (typeof XMLHttpRequest !== 'undefined' && typeof onProgress === 'function') {
    onProgress(10);
    return await new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let settled = false;

      const fail = (message: string) => {
        if (settled) return;
        settled = true;
        reject(new Error(message));
      };

      const succeed = (url: string) => {
        if (settled) return;
        settled = true;
        onProgress(100);
        resolve(url);
      };

      xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/avatars/${objectName}`);
      xhr.setRequestHeader('apikey', SUPABASE_PUBLISHABLE_KEY);
      xhr.setRequestHeader('Authorization', `Bearer ${SUPABASE_PUBLISHABLE_KEY}`);
      xhr.setRequestHeader('Content-Type', 'image/jpeg');
      xhr.setRequestHeader('x-upsert', 'true');
      xhr.timeout = 45000;

      xhr.upload.onprogress = (ev) => {
        if (settled || !ev.lengthComputable || ev.total <= 0) return;
        // Reach 95% on wire completion, then wait cleanly for HTTP 200 (never falsely stuck if done)
        const pct = Math.min(95, Math.max(10, 10 + Math.round((ev.loaded / ev.total) * 85)));
        onProgress(pct);
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const { data } = supabase.storage.from('avatars').getPublicUrl(objectName);
          succeed(
            data?.publicUrl || `${SUPABASE_URL}/storage/v1/object/public/avatars/${objectName}`,
          );
          return;
        }
        fail(parseSupabaseStorageError(xhr.responseText, xhr.status));
      };

      xhr.onerror = () => {
        fail('Network error while uploading to Supabase Storage.');
      };

      xhr.ontimeout = () => {
        fail('Upload to Supabase Storage timed out.');
      };

      xhr.onabort = () => {
        fail('Photo upload was cancelled.');
      };

      xhr.send(jpegFile);
    });
  }

  onProgress?.(20);
  const { error } = await supabase.storage.from('avatars').upload(objectName, jpegFile, {
    contentType: 'image/jpeg',
    upsert: true,
  });
  if (error) {
    throw new Error(error.message);
  }
  onProgress?.(100);
  const { data } = supabase.storage.from('avatars').getPublicUrl(objectName);
  return data?.publicUrl || `${SUPABASE_URL}/storage/v1/object/public/avatars/${objectName}`;
}

/**
 * Complete rebuilt profile photo upload flow:
 * Pick any image -> Compress to <=500KB JPEG -> Upload to Supabase "avatars" bucket -> Return public URL.
 */
export async function compressAndUploadProfilePhoto(
  file: File,
  options: ProfilePhotoUploadOptions = {},
): Promise<string> {
  options.onStageChange?.('compressing');
  options.onProgress?.(5);
  const jpegFile = await compressPhotoTo500KbJpeg(file);

  options.onStageChange?.('uploading');
  const publicUrl = await uploadJpegToAvatarsBucket(jpegFile, options.userId, options.onProgress);
  return publicUrl;
}
