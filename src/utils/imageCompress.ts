export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
  skipBelowBytes?: number;
}

const DEFAULT_MAX_DIMENSION = 1440;
const DEFAULT_QUALITY = 0.82;
const DEFAULT_SKIP_BELOW_BYTES = 160 * 1024;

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

/**
 * Compresses JPEG/PNG/WebP images in-browser before uploading to Supabase Storage
 * so large phone photos upload quickly without slowing down the app.
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return file;
  }

  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const quality = options.quality ?? DEFAULT_QUALITY;
  const skipBelowBytes = options.skipBelowBytes ?? DEFAULT_SKIP_BELOW_BYTES;

  try {
    const source = await decodeImageSource(file);
    try {
      const { width, height } = source;
      if (width <= 0 || height <= 0) return file;

      const needsResize = width > maxDimension || height > maxDimension;
      if (!needsResize && file.size <= skipBelowBytes) {
        return file;
      }

      const scale = needsResize ? Math.min(maxDimension / width, maxDimension / height) : 1;
      const targetWidth = Math.max(1, Math.round(width * scale));
      const targetHeight = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      const ctx = canvas.getContext('2d');
      if (!ctx) return file;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      source.draw(ctx, targetWidth, targetHeight);

      // Try WebP first for best compression; fallback to JPEG if unsupported or larger
      const webpBlob = await canvasToBlob(canvas, 'image/webp', quality);
      const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);

      let chosenBlob: Blob | null = null;
      let chosenMime = file.type;
      let chosenExt = '.jpg';

      if (webpBlob && jpegBlob) {
        if (webpBlob.size <= jpegBlob.size) {
          chosenBlob = webpBlob;
          chosenMime = 'image/webp';
          chosenExt = '.webp';
        } else {
          chosenBlob = jpegBlob;
          chosenMime = 'image/jpeg';
          chosenExt = '.jpg';
        }
      } else if (webpBlob) {
        chosenBlob = webpBlob;
        chosenMime = 'image/webp';
        chosenExt = '.webp';
      } else if (jpegBlob) {
        chosenBlob = jpegBlob;
        chosenMime = 'image/jpeg';
        chosenExt = '.jpg';
      }

      if (!chosenBlob || (!needsResize && chosenBlob.size >= file.size)) {
        return file;
      }

      return new File([chosenBlob], replaceFileExtension(file.name, chosenExt), {
        type: chosenMime,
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
