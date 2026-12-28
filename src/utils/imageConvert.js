const HEIC_EXT_REGEX = /\.(heic|heif)$/i;
const HEIC_MIME_TYPES = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']);

export function isHeicFile(file) {
  if (!file) return false;
  return (
    HEIC_EXT_REGEX.test(file.name || '') ||
    HEIC_MIME_TYPES.has((file.type || '').toLowerCase())
  );
}

/**
 * Converts iPhone/Samsung .heic/.heif photos to universal .jpg directly in the browser.
 * Lazy-loads `heic2any` only when needed so initial page load stays fast.
 */
export async function prepareFileForUpload(file, { onStatus } = {}) {
  if (!isHeicFile(file)) {
    return file;
  }

  if (typeof onStatus === 'function') {
    onStatus('Rasm universal JPG formatiga o‘tkazilmoqda…');
  }

  try {
    const heic2anyModule = await import('heic2any');
    const heic2any = heic2anyModule.default || heic2anyModule;

    const converted = await heic2any({
      blob: file,
      toType: 'image/jpeg',
      quality: 0.9,
    });

    const jpgBlob = Array.isArray(converted) ? converted[0] : converted;
    const baseName = (file.name || 'photo').replace(HEIC_EXT_REGEX, '');
    return new File([jpgBlob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
  } catch (err) {
    console.warn('HEIC to JPG conversion failed, uploading original:', err);
    return file;
  } finally {
    if (typeof onStatus === 'function') {
      onStatus('');
    }
  }
}
