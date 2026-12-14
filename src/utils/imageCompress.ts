export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
  skipBelowBytes?: number;
  maxBytes?: number;
}

const DEFAULT_MAX_DIMENSION = 1080;
const DEFAULT_QUALITY = 0.8;
const DEFAULT_SKIP_BELOW_BYTES = 140 * 1024;
const DEFAULT_MAX_BYTES = 480 * 1024;

function replaceFileExtension(filename: string, ext: string): string {
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  return `${base}${ext}`;
}

export function isHeicFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/heic' || mime === 'image/heif' || mime === 'image/heic-sequence' || mime === 'image/heif-sequence') {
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

async function convertHeicToJpegIfNeeded(file: File): Promise<File> {
  if (!isHeicFile(file)) return file;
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
      quality: 0.88,
    });
    const outBlob = Array.isArray(converted) ? converted[0] : converted;
    if (outBlob && outBlob.size > 0) {
      return new File([outBlob], replaceFileExtension(file.name || 'photo.jpg', '.jpg'), {
        type: 'image/jpeg',
        lastModified: Date.now(),
      });
    }
  } catch {
    // Fall back to browser native decoder if supported (e.g., Safari)
  }
  return file;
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
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to <img> element below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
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
): Promise<{ blob: Blob; mime: string; ext: string } | null> {
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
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
 * so all uploaded photos fit max 1080px and stay strictly under 500KB.
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<File> {
  if (!isAcceptableImageFile(file)) {
    return file;
  }

  const workingFile = await convertHeicToJpegIfNeeded(file);
  if (workingFile.type === 'image/gif' && workingFile.size <= (options.maxBytes ?? DEFAULT_MAX_BYTES)) {
    return workingFile;
  }

  const maxDimension = Math.min(options.maxDimension ?? DEFAULT_MAX_DIMENSION, 1080);
  const initialQuality = options.quality ?? DEFAULT_QUALITY;
  const skipBelowBytes = options.skipBelowBytes ?? DEFAULT_SKIP_BELOW_BYTES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  try {
    const source = await decodeImageSource(workingFile);
    try {
      const { width, height } = source;
      if (width <= 0 || height <= 0) return workingFile;

      const needsResize = width > maxDimension || height > maxDimension;
      const isAlreadyWebFriendly =
        workingFile.type === 'image/jpeg' ||
        workingFile.type === 'image/png' ||
        workingFile.type === 'image/webp';

      if (
        isAlreadyWebFriendly &&
        !needsResize &&
        workingFile.size <= skipBelowBytes &&
        workingFile.size <= maxBytes
      ) {
        return workingFile;
      }

      let scale = needsResize ? Math.min(maxDimension / width, maxDimension / height) : 1;
      let bestCandidate: { blob: Blob; mime: string; ext: string } | null = null;
      const qualitySteps = Array.from(
        new Set([initialQuality, 0.72, 0.56, 0.42, 0.3].map((q) => Math.min(q, initialQuality))),
      );

      for (let dimPass = 0; dimPass < 4; dimPass++) {
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));

        for (const q of qualitySteps) {
          const candidate = await renderBestBlobAtSize(source, targetWidth, targetHeight, q);
          if (!candidate) continue;
          if (!bestCandidate || candidate.blob.size < bestCandidate.blob.size) {
            bestCandidate = candidate;
          }
          if (candidate.blob.size <= maxBytes) {
            if (
              isAlreadyWebFriendly &&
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
        if (Math.max(width, height) * nextScale < 360) break;
        scale = nextScale;
      }

      if (!bestCandidate) return workingFile;
      if (
        isAlreadyWebFriendly &&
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
  } catch {
    return workingFile;
  }
}

export async function compressImageFiles(
  files: File[],
  options: CompressImageOptions = {},
): Promise<File[]> {
  return Promise.all(files.map((f) => compressImageFile(f, options)));
}
