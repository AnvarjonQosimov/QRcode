import { prepareFileForUpload } from '../utils/imageConvert';

const ENVS_MAX_BYTES = 9.5 * 1024 * 1024; // envs.sh qattiq limiti: 10 MiB
const RAW_SUPABASE_URL = (process.env.REACT_APP_SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_URL = (() => {
  if (!RAW_SUPABASE_URL) return '';
  try {
    return new URL(RAW_SUPABASE_URL).origin;
  } catch {
    return RAW_SUPABASE_URL;
  }
})();
const SUPABASE_ANON_KEY = process.env.REACT_APP_SUPABASE_ANON_KEY || '';
const SUPABASE_BUCKET = process.env.REACT_APP_SUPABASE_BUCKET || 'files';
const hasSupabase = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
let cachedGofileServer = null;
let cachedGofileAt = 0;
const GOFILE_CACHE_MS = 5 * 60 * 1000;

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
      } else {
        let message = `Server xatolik qaytardi (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.message && parsed?.error) {
            message = `${parsed.error}: ${parsed.message}`;
          } else if (parsed?.message) {
            message = parsed.message;
          } else if (parsed?.error) {
            message = parsed.error;
          }
        } catch {
          // standart xabarni saqlash
        }
        const err = new Error(message);
        err.status = xhr.status;
        reject(err);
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
    throw new Error('envs.sh to‘g‘ridan-to‘g‘ri havola qaytarmadi.');
  }

  return {
    url,
    provider: 'To‘g‘ridan-to‘g‘ri HTTPS',
    expiresNote:
      'To‘g‘ridan-to‘g‘ri havola — fayl reklamasiz darhol ochiladi va hamma uchun ishlaydi',
  };
}

async function getFastestGofileServer(signal) {
  if (cachedGofileServer && Date.now() - cachedGofileAt < GOFILE_CACHE_MS) {
    return cachedGofileServer;
  }
  const serversRes = await fetch('https://api.gofile.io/servers', { signal });
  if (!serversRes.ok) {
    throw new Error('Gofile server ro‘yxatini olib bo‘lmadi.');
  }
  const serversJson = await serversRes.json();
  const serverName = serversJson?.data?.servers?.[0]?.name || 'store1';
  cachedGofileServer = serverName;
  cachedGofileAt = Date.now();
  return serverName;
}

/**
 * Direct browser upload to Gofile.io — supports unlimited file sizes (GB+)
 * with full CORS (*), no Vercel limit, works from every phone & network.
 */
async function uploadDirectToGofile(file, { onProgress, onStatus, signal }) {
  if (typeof onStatus === 'function') {
    onStatus('Katta fayl uchun tezkor server tanlanmoqda…');
  }

  const serverName = await getFastestGofileServer(signal);

  if (typeof onStatus === 'function') {
    onStatus('');
  }

  const formData = new FormData();
  formData.append('file', file, file.name || 'file');

  const raw = await xhrRequest({
    url: `https://${serverName}.gofile.io/contents/uploadfile`,
    body: formData,
    onProgress,
    signal,
    timeoutMs: 60 * 60 * 1000, // 60 min — juda katta fayllar uchun
  });

  const json = JSON.parse(raw);
  const url = json?.data?.downloadPage;
  if (json?.status !== 'ok' || !url) {
    throw new Error('Gofile havola qaytarmadi.');
  }

  return {
    url,
    provider: 'Gofile (katta fayl)',
    expiresNote:
      'Katta fayl (>9,5 MB) Gofile sahifasi orqali ochiladi. Videoni hech qanday saytsiz to‘g‘ridan-to‘g‘ri ochish uchun 9,5 MB dan kichik fayl yuklang yoki doimiy havolani «Havola orqali» bo‘limiga qo‘ying.',
  };
}

function buildSafeObjectPath(filename) {
  const raw = filename || 'file';
  const dotIdx = raw.lastIndexOf('.');
  const ext = dotIdx >= 0 ? raw.slice(dotIdx).toLowerCase().replace(/[^a-z0-9.]/g, '') : '';
  const base = (dotIdx >= 0 ? raw.slice(0, dotIdx) : raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'file';
  const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `${unique}-${base}${ext}`;
}

/**
 * Direct upload to Supabase Storage — permanent, fast CDN, zero ads,
 * native HTTP Range video/PDF/image streaming directly from the URL.
 */
async function uploadDirectToSupabase(file, { onProgress, signal }) {
  const objectPath = buildSafeObjectPath(file.name);
  const uploadUrl = `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(SUPABASE_BUCKET)}/${objectPath}`;
  const contentType = file.type || 'application/octet-stream';

  await xhrRequest({
    url: uploadUrl,
    body: file,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': contentType,
      'x-upsert': 'false',
    },
    onProgress,
    signal,
    timeoutMs: 30 * 60 * 1000,
  });

  const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${encodeURIComponent(SUPABASE_BUCKET)}/${objectPath}`;
  return {
    url: publicUrl,
    provider: 'Supabase Storage',
    expiresNote:
      'Doimiy to‘g‘ridan-to‘g‘ri havola — rasm, PDF va video reklamasiz darhol ochiladi',
  };
}

export async function uploadFileForPublicQr(
  rawFile,
  { onProgress, onStatus, signal } = {}
) {
  if (!rawFile) {
    throw new Error('Fayl tanlanmadi');
  }

  // Auto-convert .heic/.heif photos to universal .jpg so every device opens them cleanly
  const file = await prepareFileForUpload(rawFile, { onStatus });

  // Priority 1: Supabase Storage for files <= 49.5 MB (fast direct link, zero ads)
  // For large files > 49.5 MB, skip Supabase immediately (saves upload time!) and use Gofile.io
  const SUPABASE_FREE_MAX_BYTES = 49.5 * 1024 * 1024;
  if (hasSupabase) {
    if (file.size > SUPABASE_FREE_MAX_BYTES) {
      return await uploadDirectToGofile(file, { onProgress, onStatus, signal });
    }
    try {
      return await uploadDirectToSupabase(file, { onProgress, signal });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      const msg = (err?.message || '').toLowerCase();
      const isTooLarge =
        err?.status === 413 ||
        msg.includes('payload too large') ||
        msg.includes('maximum allowed size') ||
        msg.includes('exceeded');
      if (isTooLarge) {
        if (typeof onProgress === 'function') onProgress(0, 0);
        return await uploadDirectToGofile(file, { onProgress, onStatus, signal });
      }
      throw new Error(
        `Supabase yuklashda xatolik: ${err?.message || 'noma‘lum xato'}. (Tekshiring: «files» bucket Public ekanligi va SQL ruxsatlari.)`
      );
    }
  }

  const isLocalDev = isLocalDevEnv();
  const customApi = process.env.REACT_APP_UPLOAD_API;
  const safeName = encodeURIComponent(file.name || 'file');
  const headers = {
    'Content-Type': file.type || 'application/octet-stream',
    'X-File-Name': safeName,
  };

  // On deployed site (Vercel / mobile / other devices):
  // - Files <= 9.5 MB: envs.sh (instant direct inline link, zero ads)
  // - Large files > 9.5 MB (or fallback): Gofile.io (no size limit, CORS *)
  if (!isLocalDev && !customApi) {
    if (file.size <= ENVS_MAX_BYTES) {
      try {
        return await uploadDirectToEnvs(file, { onProgress, signal });
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        // Fall through to Gofile seamlessly
      }
    }

    try {
      if (typeof onProgress === 'function') onProgress(0, 0);
      return await uploadDirectToGofile(file, { onProgress, onStatus, signal });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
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
        timeoutMs: 60 * 60 * 1000,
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