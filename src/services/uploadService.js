export const MAX_FILE_SIZE_MB = 1024; // 1 GB (lokal rejim)
export const VERCEL_MAX_FILE_SIZE_MB = 4; // Vercel serverless limiti ~4.5 MB
export const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

export function isLocalDevEnv() {
  return (
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1') &&
    window.location.port === '3000'
  );
}

function xhrUpload({ url, body, headers = {}, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.timeout = 15 * 60 * 1000; // 15 daqiqa katta fayllar uchun

    Object.entries(headers).forEach(([key, value]) => {
      xhr.setRequestHeader(key, value);
    });

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Yuklash bekor qilindi', 'AbortError'));
        return;
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }

    const startedAt = Date.now();
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && typeof onProgress === 'function') {
        const percent = Math.round((event.loaded / event.total) * 100);
        const elapsedSec = Math.max((Date.now() - startedAt) / 1000, 0.1);
        const speedMbPerSec = event.loaded / (1024 * 1024) / elapsedSec;
        onProgress(percent, speedMbPerSec);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.responseText);
      } else if (xhr.status === 413) {
        reject(
          new Error(
            'Fayl hajmi onlayn server limitidan (4 MB) katta. Uni Google Drive / Yandex Disk ga yuklab, «Havola orqali» bo‘limiga qo‘ying.'
          )
        );
      } else {
        let message = `Server xatolik qaytardi (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.error) message = parsed.error;
        } catch {
          // standart xabarni saqlash
        }
        reject(new Error(message));
      }
    };

    xhr.onerror = () =>
      reject(
        new Error(
          'Yuklash serveriga ulanib bo‘lmadi. Loyihani «npm.cmd start» buyrug‘i bilan qayta ishga tushiring.'
        )
      );
    xhr.ontimeout = () =>
      reject(new Error('Faylni yuklash vaqti tugadi.'));
    xhr.onabort = () =>
      reject(new DOMException('Yuklash bekor qilindi', 'AbortError'));

    xhr.send(body);
  });
}

export async function uploadFileForPublicQr(file, { onProgress, signal } = {}) {
  if (!file) {
    throw new Error('Fayl tanlanmadi');
  }

  const isLocalDev = isLocalDevEnv();
  const maxBytes = isLocalDev
    ? MAX_FILE_SIZE_BYTES
    : VERCEL_MAX_FILE_SIZE_MB * 1024 * 1024;

  if (file.size > maxBytes) {
    throw new Error(
      isLocalDev
        ? 'Fayl juda katta. Maksimal hajm — 1 GB. Kattaroq fayllar uchun «Havola orqali» bo‘limidan foydalaning.'
        : 'Fayl hajmi onlayn server limitidan (4 MB) katta. Uni Google Drive yoki Yandex Disk ga yuklab, «Havola orqali» bo‘limiga qo‘ying.'
    );
  }

  const customApi = process.env.REACT_APP_UPLOAD_API;
  const safeName = encodeURIComponent(file.name || 'file');
  const headers = {
    'Content-Type': file.type || 'application/octet-stream',
    'X-File-Name': safeName,
  };

  const endpoints = customApi
    ? [customApi]
    : isLocalDev
    ? ['http://localhost:3001/api/upload', '/api/upload']
    : ['/api/upload'];

  let raw = null;
  let lastError = null;

  for (const endpoint of endpoints) {
    try {
      raw = await xhrUpload({
        url: endpoint,
        body: file,
        headers,
        onProgress,
        signal,
      });
      lastError = null;
      break;
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastError = err;
    }
  }

  if (raw === null) {
    throw new Error(
      isLocalDev
        ? 'Yuklash serveri ishlamayapti. Eski terminalni to‘xtating (Ctrl+C) va «npm.cmd start» buyrug‘ini ishga tushiring.'
        : lastError?.message || 'Faylni yuklab bo‘lmadi.'
    );
  }

  const json = JSON.parse(raw);
  if (!json?.url) {
    throw new Error('Fayl uchun to‘g‘ridan-to‘g‘ri havola olinmadi.');
  }

  return {
    url: json.url,
    provider: json.provider || 'To‘g‘ridan-to‘g‘ri HTTPS havola',
    expiresNote:
      json.expiresNote ||
      'To‘g‘ridan-to‘g‘ri havola — fayl reklamasiz darhol ochiladi va hamma uchun ishlaydi',
  };
}
