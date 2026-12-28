export const MAX_FILE_SIZE_MB = 1024; // 1 GB (lokal rejim)
export const ONLINE_MAX_FILE_SIZE_MB = 100; // Onlayn rejim (to'g'ridan-to'g'ri HTTPS yuklash)
export const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

export function isLocalDevEnv() {
  return (
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1') &&
    window.location.port === '3000'
  );
}

function xhrRequest({ url, body, headers = {}, onProgress, signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.timeout = timeoutMs;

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
            'Fayl hajmi server limitidan katta. Uni Google Drive yoki Yandex Disk ga yuklab, «Havola orqali» bo‘limiga qo‘ying.'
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

    xhr.onerror = () => reject(new Error('Tarmoq xatoligi yuz berdi.'));
    xhr.ontimeout = () => reject(new Error('Faylni yuklash vaqti tugadi.'));
    xhr.onabort = () =>
      reject(new DOMException('Yuklash bekor qilindi', 'AbortError'));

    xhr.send(body);
  });
}

async function uploadDirectToEnvs(file, { onProgress, signal }) {
  const formData = new FormData();
  formData.append('file', file, file.name || 'file');

  const raw = await xhrRequest({
    url: 'https://envs.sh/',
    body: formData,
    onProgress,
    signal,
    timeoutMs: 10 * 60 * 1000,
  });

  const url = (raw || '').trim();
  if (!/^https:\/\/envs\.sh\//i.test(url)) {
    throw new Error('Fayl uchun to‘g‘ridan-to‘g‘ri havola olinmadi.');
  }

  return {
    url,
    provider: 'To‘g‘ridan-to‘g‘ri HTTPS',
    expiresNote:
      'To‘g‘ridan-to‘g‘ri havola — fayl reklamasiz darhol ochiladi va hamma uchun ishlaydi',
  };
}

export async function uploadFileForPublicQr(file, { onProgress, signal } = {}) {
  if (!file) {
    throw new Error('Fayl tanlanmadi');
  }

  const isLocalDev = isLocalDevEnv();
  const maxBytes = isLocalDev
    ? MAX_FILE_SIZE_BYTES
    : ONLINE_MAX_FILE_SIZE_MB * 1024 * 1024;

  if (file.size > maxBytes) {
    throw new Error(
      isLocalDev
        ? 'Fayl juda katta. Maksimal hajm — 1 GB. Kattaroq fayllar uchun «Havola orqali» bo‘limidan foydalaning.'
        : 'Fayl hajmi 100 MB dan katta. Uni Google Drive yoki Yandex Disk ga yuklab, «Havola orqali» bo‘limiga qo‘ying.'
    );
  }

  const customApi = process.env.REACT_APP_UPLOAD_API;
  const safeName = encodeURIComponent(file.name || 'file');
  const headers = {
    'Content-Type': file.type || 'application/octet-stream',
    'X-File-Name': safeName,
  };

  // On deployed site (Vercel / mobile / other devices): upload DIRECTLY to envs.sh
  // via CORS (zero ads, inline opening, bypasses Vercel's 4 MB body limit).
  if (!isLocalDev && !customApi) {
    try {
      return await uploadDirectToEnvs(file, { onProgress, signal });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      // Fallback to /api/upload for smaller files (<= 4 MB)
      if (file.size <= 4 * 1024 * 1024) {
        const raw = await xhrRequest({
          url: '/api/upload',
          body: file,
          headers,
          onProgress,
          signal,
          timeoutMs: 60000,
        });
        const json = JSON.parse(raw);
        if (json?.url) {
          return {
            url: json.url,
            provider: json.provider || 'To‘g‘ridan-to‘g‘ri HTTPS',
            expiresNote:
              json.expiresNote ||
              'To‘g‘ridan-to‘g‘ri havola — fayl reklamasiz darhol ochiladi va hamma uchun ishlaydi',
          };
        }
      }
      throw new Error(
        'Faylni yuklab bo‘lmadi. Internet aloqasini tekshiring yoki «Havola orqali» bo‘limidan foydalaning.'
      );
    }
  }

  const endpoints = customApi
    ? [customApi]
    : ['http://localhost:3001/api/upload', '/api/upload'];

  let raw = null;
  let lastError = null;

  for (const endpoint of endpoints) {
    try {
      raw = await xhrRequest({
        url: endpoint,
        body: file,
        headers,
        onProgress,
        signal,
        timeoutMs: 15 * 60 * 1000,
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
    provider: json.provider || 'To‘g‘ridan-to‘g‘ri HTTPS',
    expiresNote:
      json.expiresNote ||
      'To‘g‘ridan-to‘g‘ri havola — fayl reklamasiz darhol ochiladi va hamma uchun ishlaydi',
  };
}
