const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const zlib = require('zlib');

const PORT = Number(process.env.PORT) || 3001;
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const BUILD_DIR = path.join(__dirname, 'build');
const MAX_SIZE_BYTES = 1024 * 1024 * 1024; // 1 GB
const CATBOX_MAX_BYTES = 25 * 1024 * 1024; // 25 MB fast threshold for instant catbox.moe upload
const CATBOX_TIMEOUT_MS = 25000; // 25s strict timeout — never hang on upload
const FILE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours for local files

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.ico': 'image/x-icon',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.csv']);

function getMimeType(filename, fallback) {
  const ext = path.extname(filename || '').toLowerCase();
  return MIME_TYPES[ext] || fallback || 'application/octet-stream';
}

function sanitizeFilename(name) {
  let decoded = name || 'file';
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw string
  }
  const base = path.basename(decoded);
  const cleaned = base.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'file';
}

function getLocalLanIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_URL) {
    return process.env.PUBLIC_URL.replace(/\/+$/, '');
  }
  const forwardedHost = req.headers['x-forwarded-host'];
  const forwardedProto = req.headers['x-forwarded-proto'] || 'http';
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  const host = req.headers.host || '';
  if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
    return `http://${host}`;
  }
  return `http://${getLocalLanIp()}:${PORT}`;
}

function cleanupOldFiles() {
  try {
    const now = Date.now();
    for (const entry of fs.readdirSync(UPLOAD_DIR)) {
      const fullPath = path.join(UPLOAD_DIR, entry);
      const stat = fs.statSync(fullPath);
      if (now - stat.mtimeMs > FILE_TTL_MS) {
        fs.rmSync(fullPath, { recursive: true, force: true });
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

setInterval(cleanupOldFiles, 30 * 60 * 1000).unref();

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

/**
 * Stream a file to catbox.moe without loading the whole file into RAM
 * (uses Node's native fs.openAsBlob).
 */
async function uploadToCatbox(filePath, filename, mimeType) {
  const blob = typeof fs.openAsBlob === 'function'
    ? await fs.openAsBlob(filePath, { type: mimeType })
    : new Blob([await fs.promises.readFile(filePath)], { type: mimeType });

  const formData = new FormData();
  formData.append('reqtype', 'fileupload');
  formData.append('fileToUpload', blob, filename);

  const response = await fetch('https://catbox.moe/user/api.php', {
    method: 'POST',
    body: formData,
    signal: AbortSignal.timeout(CATBOX_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`catbox.moe status ${response.status}`);
  }

  const text = (await response.text()).trim();
  if (!/^https:\/\/files\.catbox\.moe\//i.test(text)) {
    throw new Error(`Unexpected response from catbox.moe: ${text.slice(0, 120)}`);
  }

  return text;
}

/**
 * Serve any file with HTTP Range (206 Partial Content), ETag, and inline header
 * so large PDFs, videos, and images open instantaneously on phones.
 */
function streamFileWithRange(req, res, filePath, filename, options = {}) {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const mime = getMimeType(filename);
  const ext = path.extname(filename).toLowerCase();
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag });
    res.end();
    return;
  }

  const cacheControl = options.immutable
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=86400';

  const baseHeaders = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
    'ETag': etag,
    'X-Content-Type-Options': 'nosniff',
  };

  if (options.inline) {
    baseHeaders['Content-Disposition'] = `inline; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }

  // Handle Range requests for instant progressive opening of PDFs & videos
  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1;

      if (start >= totalSize || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
        res.end();
        return;
      }

      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Content-Length': end - start + 1,
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath, { start, end, highWaterMark: 256 * 1024 }).pipe(res);
      return;
    }
  }

  // Gzip compression for small/medium text assets (HTML, JS, CSS, SVG, JSON)
  const acceptEncoding = req.headers['accept-encoding'] || '';
  if (
    !options.inline &&
    COMPRESSIBLE_EXTS.has(ext) &&
    acceptEncoding.includes('gzip') &&
    totalSize > 1024
  ) {
    res.writeHead(200, {
      ...baseHeaders,
      'Content-Encoding': 'gzip',
      'Vary': 'Accept-Encoding',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': totalSize,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath, { highWaterMark: 256 * 1024 }).pipe(res);
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-File-Name, Range',
    });
    res.end();
    return;
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, maxSizeMb: 1024 });
    return;
  }

  if (pathname === '/api/upload' && req.method === 'POST') {
    const rawName = req.headers['x-file-name'] || 'file';
    const filename = sanitizeFilename(rawName);
    const mimeType = getMimeType(filename, req.headers['content-type']);
    const id = crypto.randomBytes(6).toString('hex');
    const dir = path.join(UPLOAD_DIR, id);
    const filePath = path.join(dir, filename);

    fs.mkdirSync(dir, { recursive: true });
    const writeStream = fs.createWriteStream(filePath, { highWaterMark: 256 * 1024 });
    let received = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      received += chunk.length;
      if (received > MAX_SIZE_BYTES && !aborted) {
        aborted = true;
        writeStream.destroy();
        fs.rmSync(dir, { recursive: true, force: true });
        sendJson(res, 413, { error: 'Fayl hajmi 1 GB dan oshmasligi kerak' });
        req.destroy();
      }
    });

    req.pipe(writeStream);

    writeStream.on('finish', async () => {
      if (aborted) return;

      // Small/medium files (<= 25 MB): upload to catbox.moe with a strict 25s timeout
      // for a fast, permanent, global, ad-free HTTPS link.
      if (received <= CATBOX_MAX_BYTES) {
        try {
          const directUrl = await uploadToCatbox(filePath, filename, mimeType);
          fs.rmSync(dir, { recursive: true, force: true });
          sendJson(res, 200, {
            url: directUrl,
            id,
            filename,
            size: received,
            provider: 'To‘g‘ridan-to‘g‘ri HTTPS',
            expiresNote: 'Doimiy to‘g‘ridan-to‘g‘ri havola — fayl reklamasiz darhol ochiladi va hamma uchun ishlaydi',
          });
          return;
        } catch (err) {
          console.error('catbox.moe upload skipped/timed out, using fast local Range server:', err.message);
        }
      }

      // Large files (> 25 MB up to 1 GB) or timeout fallback: return instant HTTP Range URL (< 1s)
      const baseUrl = getPublicBaseUrl(req);
      const localUrl = `${baseUrl}/f/${id}/${encodeURIComponent(filename)}`;
      sendJson(res, 200, {
        url: localUrl,
        id,
        filename,
        size: received,
        provider: 'Tezkor server (Range)',
        expiresNote:
          received > CATBOX_MAX_BYTES
            ? 'Katta fayl soniyalarda tayyor — reklamasiz oqimli ochiladi (ushbu Wi-Fi tarmoqda / serveringizda, 24 soat)'
            : 'Reklamasiz to‘g‘ridan-to‘g‘ri havola — oqimli ochiladi (ushbu Wi-Fi tarmoqda / serveringizda, 24 soat)',
      });
    });

    writeStream.on('error', () => {
      if (aborted) return;
      aborted = true;
      fs.rmSync(dir, { recursive: true, force: true });
      sendJson(res, 500, { error: 'Faylni saqlashda xatolik yuz berdi' });
    });

    return;
  }

  // Direct inline file serving with HTTP Range support (instant opening of PDFs & videos)
  if (pathname.startsWith('/f/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const parts = pathname.slice(3).split('/');
    const id = parts[0];
    const requestedName = parts.slice(1).join('/');
    if (!id || !/^[a-f0-9]+$/i.test(id)) {
      res.writeHead(404);
      res.end('File not found');
      return;
    }

    const dir = path.join(UPLOAD_DIR, id);
    if (!fs.existsSync(dir)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Fayl topilmadi yoki saqlash muddati tugagan.');
      return;
    }

    const files = fs.readdirSync(dir);
    let decodedReq = requestedName;
    try {
      decodedReq = decodeURIComponent(requestedName);
    } catch {
      // keep raw
    }
    const filename = files.includes(decodedReq) ? decodedReq : files[0];

    if (!filename) {
      res.writeHead(404);
      res.end('File not found');
      return;
    }

    const filePath = path.join(dir, filename);
    streamFileWithRange(req, res, filePath, filename, { inline: true, immutable: false });
    return;
  }

  // Serve built React app with Gzip & immutable asset caching
  if (fs.existsSync(BUILD_DIR)) {
    let targetPath = path.join(BUILD_DIR, pathname === '/' ? 'index.html' : pathname);
    if (!targetPath.startsWith(BUILD_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
      targetPath = path.join(BUILD_DIR, 'index.html');
    }
    const isHashedAsset = pathname.startsWith('/static/');
    streamFileWithRange(req, res, targetPath, path.basename(targetPath), {
      inline: false,
      immutable: isHashedAsset,
    });
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('QR File server is running.');
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`QR File server running at http://${getLocalLanIp()}:${PORT}`);
});
