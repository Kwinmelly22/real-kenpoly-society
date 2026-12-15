export interface CompressImageOptions {
  maxDimension?: number;
  maxWidth?: number;
  quality?: number;
  skipBelowBytes?: number;
  maxBytes?: number;
  forceJpeg?: boolean;
  strictDecode?: boolean;
}

const DEFAULT_MAX_DIMENSION = 1080;
const DEFAULT_QUALITY = 0.8;
const DEFAULT_SKIP_BELOW_BYTES = 140 * 1024;
const DEFAULT_MAX_BYTES = 480 * 1024;

export const PROFILE_PHOTO_MAX_WIDTH = 800;
export const PROFILE_PHOTO_MAX_BYTES = 500 * 1024;

function replaceFileExtension(filename: string, ext: string): string {
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  return `${base}${ext}`;
}

export function isHeicFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.includes('heic') || mime.includes('heif')) {
    return true;
  }
  const name = (file.name || '').toLowerCase();
  return name.endsWith('.heic') || name.endsWith('.heif');
}

export function isAcceptableImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const name = (file.name || '').toLowerCase();
  return (
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.png') ||
    name.endsWith('.webp') ||
    name.endsWith('.gif') ||
    name.endsWith('.heic') ||
    name.endsWith('.heif')
  );
}

async function convertHeicToJpegIfNeeded(
  file: File,
): Promise<{ file: File; heicConversionFailed: boolean }> {
  if (!isHeicFile(file)) return { file, heicConversionFailed: false };
  try {
    const heicMod = await import('heic2any');
    const heic2anyFn = (heicMod.default ?? heicMod) as unknown as (opts: {
      blob: Blob;
      toType?: string;
      quality?: number;
    }) => Promise<Blob | Blob[]>;
    const converted = await heic2anyFn({
      blob: file,
      toType: 'image/jpeg',
      quality: 0.9,
    });
    const outBlob = Array.isArray(converted) ? converted[0] : converted;
    if (outBlob && outBlob.size > 0) {
      return {
        file: new File([outBlob], replaceFileExtension(file.name || 'photo.jpg', '.jpg'), {
          type: 'image/jpeg',
          lastModified: Date.now(),
        }),
        heicConversionFailed: false,
      };
    }
  } catch {
    // Fall back to browser native decoder if supported (e.g., iOS/macOS Safari)
  }
  return { file, heicConversionFailed: true };
}

/**
 * Generates a browser-displayable preview URL (converts HEIC -> JPEG first so Chrome/Android/Firefox show previews cleanly).
 * Returns null if preview conversion fails for HEIC on non-Safari browsers.
 */
export async function createSafeImagePreviewUrl(file: File): Promise<string | null> {
  if (isHeicFile(file)) {
    const { file: converted, heicConversionFailed } = await convertHeicToJpegIfNeeded(file);
    if (!heicConversionFailed) {
      return URL.createObjectURL(converted);
    }
  }
  return URL.createObjectURL(file);
}

async function decodeImageSource(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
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
        const bitmap = await createImageBitmap(file);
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
        // Fallback to <img> element below
      }
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => {
        if ((el.naturalWidth || el.width) > 0 && (el.naturalHeight || el.height) > 0) {
          resolve(el);
        } else {
          reject(new Error('Image has invalid dimensions.'));
        }
      };
      el.onerror = () => reject(new Error('Could not decode image in browser.'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

async function renderBestBlobAtSize(
  source: {
    width: number;
    height: number;
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  },
  targetWidth: number,
  targetHeight: number,
  quality: number,
  forceJpeg = false,
): Promise<{ blob: Blob; mime: string; ext: string } | null> {
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (forceJpeg) {
    // Fill transparent PNG/WebP areas with solid white so JPEG doesn't get black halos/backgrounds
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    source.draw(ctx, targetWidth, targetHeight);
    const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
    return jpegBlob ? { blob: jpegBlob, mime: 'image/jpeg', ext: '.jpg' } : null;
  }

  source.draw(ctx, targetWidth, targetHeight);

  const [webpBlob, jpegBlob] = await Promise.all([
    canvasToBlob(canvas, 'image/webp', quality),
    canvasToBlob(canvas, 'image/jpeg', quality),
  ]);

  if (webpBlob && jpegBlob) {
    return webpBlob.size <= jpegBlob.size
      ? { blob: webpBlob, mime: 'image/webp', ext: '.webp' }
      : { blob: jpegBlob, mime: 'image/jpeg', ext: '.jpg' };
  }
  if (webpBlob) return { blob: webpBlob, mime: 'image/webp', ext: '.webp' };
  if (jpegBlob) return { blob: jpegBlob, mime: 'image/jpeg', ext: '.jpg' };
  return null;
}

/**
 * Compresses JPG/PNG/WebP/HEIC/HEIF images in-browser (converting HEIC -> JPG first)
 * so uploaded photos fit within target bounds and byte limits.
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<File> {
  const forceJpeg = Boolean(options.forceJpeg);
  const strictDecode = Boolean(options.strictDecode);

  if (!isAcceptableImageFile(file)) {
    if (strictDecode) {
      throw new Error('Unsupported image format. Please select a JPG, PNG, or HEIC photo.');
    }
    return file;
  }

  const wasHeic = isHeicFile(file);
  const { file: workingFile, heicConversionFailed } = await convertHeicToJpegIfNeeded(file);

  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!forceJpeg && workingFile.type === 'image/gif' && workingFile.size <= maxBytes) {
    return workingFile;
  }

  const maxWidth = options.maxWidth;
  const maxDimension = Math.min(options.maxDimension ?? DEFAULT_MAX_DIMENSION, 1080);
  const initialQuality = options.quality ?? DEFAULT_QUALITY;
  const skipBelowBytes = options.skipBelowBytes ?? DEFAULT_SKIP_BELOW_BYTES;

  try {
    const source = await decodeImageSource(workingFile);
    try {
      const { width, height } = source;
      if (width <= 0 || height <= 0) {
        if (strictDecode) {
          throw new Error('Selected photo appears empty or corrupted. Please choose another photo.');
        }
        return workingFile;
      }

      const needsResize =
        typeof maxWidth === 'number'
          ? width > maxWidth || height > 2400
          : width > maxDimension || height > maxDimension;

      const isAlreadyTargetFormat = forceJpeg
        ? workingFile.type === 'image/jpeg' || workingFile.type === 'image/jpg'
        : workingFile.type === 'image/jpeg' ||
          workingFile.type === 'image/png' ||
          workingFile.type === 'image/webp';

      if (
        isAlreadyTargetFormat &&
        !needsResize &&
        workingFile.size <= skipBelowBytes &&
        workingFile.size <= maxBytes
      ) {
        return workingFile;
      }

      let scale = 1;
      if (typeof maxWidth === 'number') {
        if (width > maxWidth) {
          scale = maxWidth / width;
        }
        if (height * scale > 2400) {
          scale = Math.min(scale, 2400 / height);
        }
      } else if (needsResize) {
        scale = Math.min(maxDimension / width, maxDimension / height);
      }

      let bestCandidate: { blob: Blob; mime: string; ext: string } | null = null;
      const qualitySteps = Array.from(
        new Set(
          [initialQuality, 0.78, 0.68, 0.56, 0.44, 0.34].map((q) => Math.min(q, initialQuality)),
        ),
      );

      for (let dimPass = 0; dimPass < 5; dimPass++) {
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));

        for (const q of qualitySteps) {
          const candidate = await renderBestBlobAtSize(
            source,
            targetWidth,
            targetHeight,
            q,
            forceJpeg,
          );
          if (!candidate) continue;
          if (!bestCandidate || candidate.blob.size < bestCandidate.blob.size) {
            bestCandidate = candidate;
          }
          if (candidate.blob.size <= maxBytes) {
            if (
              isAlreadyTargetFormat &&
              !needsResize &&
              workingFile.size <= maxBytes &&
              candidate.blob.size >= workingFile.size
            ) {
              return workingFile;
            }
            return new File(
              [candidate.blob],
              replaceFileExtension(workingFile.name || 'photo.jpg', candidate.ext),
              {
                type: candidate.mime,
                lastModified: Date.now(),
              },
            );
          }
        }

        // Still over maxBytes -> scale down further
        const nextScale = scale * 0.72;
        if (Math.min(width * nextScale, Math.max(width, height) * nextScale) < 220) break;
        scale = nextScale;
      }

      if (!bestCandidate) {
        if (strictDecode) {
          throw new Error('Could not process this photo for upload. Please try another photo.');
        }
        return workingFile;
      }

      if (strictDecode && bestCandidate.blob.size > maxBytes) {
        throw new Error(
          `Photo is still too large (${Math.round(bestCandidate.blob.size / 1024)}KB). Please choose a smaller photo under 500KB.`,
        );
      }

      if (
        isAlreadyTargetFormat &&
        !needsResize &&
        workingFile.size <= maxBytes &&
        bestCandidate.blob.size >= workingFile.size
      ) {
        return workingFile;
      }

      return new File(
        [bestCandidate.blob],
        replaceFileExtension(workingFile.name || 'photo.jpg', bestCandidate.ext),
        {
          type: bestCandidate.mime,
          lastModified: Date.now(),
        },
      );
    } finally {
      source.cleanup();
    }
  } catch (err) {
    if (strictDecode) {
      if (wasHeic && heicConversionFailed) {
        throw new Error(
          'Could not convert this iPhone HEIC photo in your browser. Please save it as JPG or take a screenshot and try again.',
        );
      }
      if (err instanceof Error && err.message) {
        throw err;
      }
      throw new Error('Could not prepare this photo for upload. Please try another JPG or PNG.');
    }
    return workingFile;
  }
}

/**
 * Compresses JPG, PNG, WebP, GIF, or iPhone HEIC/HEIF profile photos strictly to:
 * - max 800px width (aspect ratio preserved)
 * - max 500KB file size
 * - JPEG format (.jpg)
 * Throws a clear user-facing error if the image cannot be decoded or converted.
 */
export async function compressProfilePhotoToJpeg(file: File): Promise<File> {
  return compressImageFile(file, {
    maxWidth: PROFILE_PHOTO_MAX_WIDTH,
    maxBytes: PROFILE_PHOTO_MAX_BYTES,
    quality: 0.85,
    skipBelowBytes: 180 * 1024,
    forceJpeg: true,
    strictDecode: true,
  });
}

export async function compressImageFiles(
  files: File[],
  options: CompressImageOptions = {},
): Promise<File[]> {
  return Promise.all(files.map((f) => compressImageFile(f, options)));
}
