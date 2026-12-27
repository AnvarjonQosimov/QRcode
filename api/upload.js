const path = require('path');

const MIME_TYPES = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
};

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

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-File-Name');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const filename = sanitizeFilename(req.headers['x-file-name'] || 'file');
    const ext = path.extname(filename).toLowerCase();
    const mimeType =
      MIME_TYPES[ext] || req.headers['content-type'] || 'application/octet-stream';

    const buffer = await readRawBody(req);
    if (!buffer.length) {
      res.status(400).json({ error: 'Fayl bo‘sh' });
      return;
    }

    const blob = new Blob([buffer], { type: mimeType });
    const formData = new FormData();
    formData.append('reqtype', 'fileupload');
    formData.append('fileToUpload', blob, filename);

    const response = await fetch('https://catbox.moe/user/api.php', {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(25000),
    });

    if (!response.ok) {
      throw new Error(`catbox.moe status ${response.status}`);
    }

    const url = (await response.text()).trim();
    if (!/^https:\/\/files\.catbox\.moe\//i.test(url)) {
      throw new Error('Unexpected response from catbox.moe');
    }

    res.status(200).json({
      url,
      filename,
      size: buffer.length,
      provider: 'To‘g‘ridan-to‘g‘ri HTTPS',
      expiresNote:
        'Doimiy to‘g‘ridan-to‘g‘ri havola — fayl reklamasiz darhol ochiladi va hamma uchun ishlaydi',
    });
  } catch (err) {
    res.status(502).json({
      error:
        'Faylni yuklab bo‘lmadi. Katta fayllar (>4 MB) uchun «Havola orqali» bo‘limidan foydalaning.',
    });
  }
};
