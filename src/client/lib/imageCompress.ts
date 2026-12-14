/**
 * Compresses an uploaded bill/receipt image client-side so 2G/3G uploads
 * stay fast (~150-300 KB) and fit comfortably in IndexedDB outbox.
 */
export async function compressReceiptImage(file: File): Promise<{ blob: Blob; contentType: string }> {
  const maxDimension = 1280;
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, contentType: file.type || 'image/jpeg' };
    }
    ctx.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.75)
    );
    if (!blob) {
      return { blob: file, contentType: file.type || 'image/jpeg' };
    }
    return { blob, contentType: 'image/jpeg' };
  } finally {
    bitmap.close();
  }
}
