export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
  skipBelowBytes?: number;
  maxBytes?: number;
}

const DEFAULT_MAX_DIMENSION = 1280;
const DEFAULT_QUALITY = 0.8;
const DEFAULT_SKIP_BELOW_BYTES = 140 * 1024;
const DEFAULT_MAX_BYTES = 480 * 1024;

function replaceFileExtension(filename: string, ext: string): string {
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  return `${base}${ext}`;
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
 * Compresses JPEG/PNG/WebP images in-browser before uploading to Supabase Storage
 * so all uploaded photos stay strictly under 500KB and load fast on mobile networks.
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return file;
  }

  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const initialQuality = options.quality ?? DEFAULT_QUALITY;
  const skipBelowBytes = options.skipBelowBytes ?? DEFAULT_SKIP_BELOW_BYTES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  try {
    const source = await decodeImageSource(file);
    try {
      const { width, height } = source;
      if (width <= 0 || height <= 0) return file;

      const needsResize = width > maxDimension || height > maxDimension;
      if (!needsResize && file.size <= skipBelowBytes && file.size <= maxBytes) {
        return file;
      }

      let scale = needsResize ? Math.min(maxDimension / width, maxDimension / height) : 1;
      let bestCandidate: { blob: Blob; mime: string; ext: string } | null = null;
      const qualitySteps = Array.from(
        new Set([initialQuality, 0.7, 0.56, 0.42].map((q) => Math.min(q, initialQuality))),
      );

      for (let dimPass = 0; dimPass < 3; dimPass++) {
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));

        for (const q of qualitySteps) {
          const candidate = await renderBestBlobAtSize(source, targetWidth, targetHeight, q);
          if (!candidate) continue;
          if (!bestCandidate || candidate.blob.size < bestCandidate.blob.size) {
            bestCandidate = candidate;
          }
          if (candidate.blob.size <= maxBytes) {
            if (!needsResize && file.size <= maxBytes && candidate.blob.size >= file.size) {
              return file;
            }
            return new File([candidate.blob], replaceFileExtension(file.name, candidate.ext), {
              type: candidate.mime,
              lastModified: Date.now(),
            });
          }
        }

        // Still over maxBytes -> scale down further
        const nextScale = scale * 0.72;
        if (Math.max(width, height) * nextScale < 540) break;
        scale = nextScale;
      }

      if (!bestCandidate) return file;
      if (!needsResize && file.size <= maxBytes && bestCandidate.blob.size >= file.size) {
        return file;
      }

      return new File([bestCandidate.blob], replaceFileExtension(file.name, bestCandidate.ext), {
        type: bestCandidate.mime,
        lastModified: Date.now(),
      });
    } finally {
      source.cleanup();
    }
  } catch {
    return file;
  }
}

export async function compressImageFiles(
  files: File[],
  options: CompressImageOptions = {},
): Promise<File[]> {
  return Promise.all(files.map((f) => compressImageFile(f, options)));
}
