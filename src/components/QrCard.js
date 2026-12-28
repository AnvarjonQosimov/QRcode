import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  IconCheck,
  IconCopy,
  IconDownload,
  IconExternal,
  IconFile,
  IconGlobe,
  IconLink,
  IconPlus,
  IconPrint,
  IconSliders,
} from './Icons';
import {
  formatFileSize,
  sanitizeDownloadName,
  triggerBlobDownload,
} from '../utils/format';

const COLOR_PRESETS = [
  { id: 'black', label: 'Qora', value: '#0f172a' },
  { id: 'slate', label: 'Grafit', value: '#334155' },
  { id: 'navy', label: 'Ko‘k', value: '#1e3a8a' },
  { id: 'forest', label: 'Yashil', value: '#14532d' },
];

const ERROR_LEVELS = [
  { id: 'M', label: 'M (standart)' },
  { id: 'Q', label: 'Q (ishonchli)' },
  { id: 'H', label: 'H (maksimal)' },
];

const QR_CENTER_LOGO = '/logos/qr-center-logo.png';

const EXPORT_SIZES = [512, 1024, 2048];
const PREVIEW_SIZES = [
  { id: 180, label: 'Kichik' },
  { id: 240, label: 'O‘rta' },
  { id: 300, label: 'Katta' },
];

let cachedLogoPromise = null;

function loadLogoImage(src) {
  if (!cachedLogoPromise) {
    cachedLogoPromise = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = (err) => {
        cachedLogoPromise = null;
        reject(err);
      };
      img.src = src;
    });
  }
  return cachedLogoPromise;
}

// Preload logo in idle time so QR renders with logo instantly (<5 ms)
if (typeof window !== 'undefined') {
  const preload = () => {
    loadLogoImage(QR_CENTER_LOGO).catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(preload);
  } else {
    setTimeout(preload, 300);
  }
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function drawCenterLogo(ctx, canvasSize, logoImg) {
  const logoSize = Math.round(canvasSize * 0.22);
  const pad = Math.round(canvasSize * 0.022);
  const boxSize = logoSize + pad * 2;
  const boxX = Math.round((canvasSize - boxSize) / 2);
  const boxY = Math.round((canvasSize - boxSize) / 2);
  const radius = Math.round(boxSize * 0.16);

  ctx.save();
  drawRoundedRect(ctx, boxX, boxY, boxSize, boxSize, radius);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  const imgX = Math.round((canvasSize - logoSize) / 2);
  const imgY = Math.round((canvasSize - logoSize) / 2);
  const imgRadius = Math.round(logoSize * 0.12);
  drawRoundedRect(ctx, imgX, imgY, logoSize, logoSize, imgRadius);
  ctx.clip();
  ctx.drawImage(logoImg, imgX, imgY, logoSize, logoSize);
  ctx.restore();
}

export default function QrCard({ item, onReset, onUpdateLabel }) {
  const canvasRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fgColor, setFgColor] = useState('#0f172a');
  const [errorLevel, setErrorLevel] = useState('H');
  const [previewSize, setPreviewSize] = useState(240);
  const [exportSize, setExportSize] = useState(1024);
  const [includeCaption, setIncludeCaption] = useState(true);
  const [renderError, setRenderError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas || !item?.url) return;

    setRenderError('');
    const isSmallScreen =
      typeof window !== 'undefined' && window.innerWidth <= 560;
    const renderSize = isSmallScreen ? 320 : 480;
    const logoPromise = loadLogoImage(QR_CENTER_LOGO).catch(() => null);

    QRCode.toCanvas(
      canvas,
      item.url,
      {
        width: renderSize,
        margin: 2,
        errorCorrectionLevel: errorLevel,
        color: {
          dark: fgColor,
          light: '#ffffff',
        },
      },
      async (err) => {
        if (cancelled) return;
        // Remove inline pixel width/height set by qrcode lib so CSS handles responsive scaling
        canvas.style.width = '';
        canvas.style.height = '';
        if (err) {
          setRenderError('Ushbu havola uchun QR-kod tayyorlab bo‘lmadi.');
          return;
        }
        const logoImg = await logoPromise;
        if (cancelled || !logoImg) return;
        drawCenterLogo(canvas.getContext('2d'), renderSize, logoImg);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [item?.url, fgColor, errorLevel]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(item.url);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = item.url;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadPng = async () => {
    const filename = `${sanitizeDownloadName(item.label)}-qr.png`;
    const qrCanvas = document.createElement('canvas');

    await QRCode.toCanvas(qrCanvas, item.url, {
      width: exportSize,
      margin: 4,
      errorCorrectionLevel: errorLevel,
      color: {
        dark: fgColor,
        light: '#ffffff',
      },
    });

    try {
      const logoImg = await loadLogoImage(QR_CENTER_LOGO);
      drawCenterLogo(qrCanvas.getContext('2d'), exportSize, logoImg);
    } catch {
      // Logo yuklanmasa ham QR-kod eksport qilinadi
    }

    if (!includeCaption) {
      qrCanvas.toBlob((blob) => {
        if (blob) triggerBlobDownload(blob, filename);
      }, 'image/png');
      return;
    }

    const padding = Math.round(exportSize * 0.05);
    const captionHeight = Math.round(exportSize * 0.11);
    const finalCanvas = document.createElement('canvas');
    finalCanvas.width = exportSize;
    finalCanvas.height = exportSize + captionHeight;

    const ctx = finalCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);
    ctx.drawImage(qrCanvas, 0, 0);

    const fontSize = Math.max(16, Math.round(exportSize * 0.032));
    ctx.font = `500 ${fontSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let caption = item.label || item.url;
    const maxWidth = exportSize - padding * 2;
    while (caption.length > 6 && ctx.measureText(caption).width > maxWidth) {
      caption = `${caption.slice(0, -2)}…`;
    }
    ctx.fillText(
      caption,
      exportSize / 2,
      exportSize + Math.round(captionHeight * 0.36)
    );

    finalCanvas.toBlob((blob) => {
      if (blob) triggerBlobDownload(blob, filename);
    }, 'image/png');
  };

  const handleDownloadSvg = async () => {
    let svg = await QRCode.toString(item.url, {
      type: 'svg',
      margin: 3,
      errorCorrectionLevel: errorLevel,
      color: {
        dark: fgColor,
        light: '#ffffff',
      },
    });

    try {
      const viewBoxMatch = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
      if (viewBoxMatch) {
        const vbSize = Number(viewBoxMatch[1]);
        const response = await fetch(QR_CENTER_LOGO);
        const logoBlob = await response.blob();
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.readAsDataURL(logoBlob);
        });
        const logoSize = vbSize * 0.22;
        const pad = vbSize * 0.022;
        const boxSize = logoSize + pad * 2;
        const boxPos = (vbSize - boxSize) / 2;
        const logoPos = (vbSize - logoSize) / 2;
        const overlay = `<rect x="${boxPos}" y="${boxPos}" width="${boxSize}" height="${boxSize}" rx="${boxSize * 0.16}" fill="#ffffff"/><image href="${dataUrl}" x="${logoPos}" y="${logoPos}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid slice"/>`;
        svg = svg.replace('</svg>', `${overlay}</svg>`);
      }
    } catch {
      // Logo qo'shilmasa ham SVG eksport qilinadi
    }

    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    triggerBlobDownload(blob, `${sanitizeDownloadName(item.label)}-qr.svg`);
  };

  const isVideo = /\.(mp4|webm|mov|m4v|avi|mkv|3gp)(\?|$)/i.test(
    `${item?.label || ''} ${item?.url || ''}`
  );

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="qr-result">
      <div className="qr-result-header">
        <div className="qr-meta">
          <div className="qr-file-badge">
            {item.type === 'file' ? <IconFile size={17} /> : <IconLink size={17} />}
          </div>
          <div className="qr-meta-text">
            <div className="qr-title" title={item.label}>
              {item.label}
            </div>
            <div className="qr-subtitle">
              <span className="status-dot" />
              <span>Havola orqali hamma uchun ochiq</span>
              {item.size > 0 && (
                <>
                  <span className="meta-sep">•</span>
                  <span>{formatFileSize(item.size)}</span>
                </>
              )}
              {item.provider && (
                <>
                  <span className="meta-sep">•</span>
                  <span>{item.provider}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <span className="universal-pill" title="iOS, Android va barcha skanerlarda ishlaydi">
          <IconGlobe size={13} />
          Hamma uchun
        </span>
      </div>

      <div className="qr-preview-box">
        <div className="print-watermark" aria-hidden="true">
          <div className="print-watermark-cell">
            <img src="/logos/tayyor-loyiha.jpg" alt="" />
          </div>
          <div className="print-watermark-cell">
            <img src="/logos/oltin-nisbat.jpg" alt="" />
          </div>
          <div className="print-watermark-cell">
            <img src="/logos/oltin-nisbat.jpg" alt="" />
          </div>
          <div className="print-watermark-cell">
            <img src="/logos/tayyor-loyiha.jpg" alt="" />
          </div>
          <div className="print-watermark-cell">
            <img src="/logos/tayyor-loyiha.jpg" alt="" />
          </div>
          <div className="print-watermark-cell">
            <img src="/logos/oltin-nisbat.jpg" alt="" />
          </div>
        </div>
        <div
          className="qr-canvas-frame"
          style={{ maxWidth: `${previewSize + 18}px` }}
        >
          <canvas
            ref={canvasRef}
            width={512}
            height={512}
            aria-label={`${item.label} uchun QR-kod`}
          />
        </div>
        <div className="qr-print-caption">
          <div className="qr-print-title">{item.label}</div>
          <div className="qr-print-sub">Faylni ochish uchun kamerani yo‘naltiring</div>
        </div>
        {renderError ? (
          <p className="inline-error">{renderError}</p>
        ) : (
          <p className="qr-hint">
            Kamerani yo‘naltiring — fayl reklamasiz darhol ochiladi
          </p>
        )}
      </div>

      <div className="link-box">
        <input
          type="text"
          readOnly
          value={item.url}
          className="link-input"
          aria-label="Ochiq havola"
          onFocus={(e) => e.target.select()}
        />
        <button
          type="button"
          className={`btn btn-secondary btn-icon-text ${copied ? 'is-copied' : ''}`}
          onClick={handleCopy}
        >
          {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
          <span>{copied ? 'Nusxalandi' : 'Nusxalash'}</span>
        </button>
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-secondary btn-icon-text"
          title={isVideo ? 'Videoni alohida oynada ochish' : 'Alohida oynada ochish'}
          aria-label={isVideo ? 'Videoni alohida oynada ochish' : 'Havolani yangi oynada ochish'}
        >
          <IconExternal size={15} />
          <span>{isVideo ? 'Videoni ochish' : 'Ochish'}</span>
        </a>
      </div>

      {item.expiresNote && (
        <div className="expires-note">{item.expiresNote}</div>
      )}

      <div className="actions-row">
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleDownloadPng}
        >
          <IconDownload size={16} />
          <span>PNG yuklash</span>
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handleDownloadSvg}
        >
          <IconDownload size={16} />
          <span>SVG yuklash</span>
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handlePrint}
        >
          <IconPrint size={16} />
          <span>Chop etish</span>
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={onReset}
        >
          <IconPlus size={16} />
          <span>Yangi</span>
        </button>
      </div>

      <div className="settings-section">
        <button
          type="button"
          className="settings-toggle"
          onClick={() => setSettingsOpen((v) => !v)}
          aria-expanded={settingsOpen}
        >
          <IconSliders size={15} />
          <span>QR-kod sozlamalari</span>
          <span className={`chevron ${settingsOpen ? 'is-open' : ''}`}>▾</span>
        </button>

        {settingsOpen && (
          <div className="settings-panel">
            {onUpdateLabel && (
              <div className="setting-group setting-group-full">
                <label className="setting-label" htmlFor="qr-label-edit">
                  Fayl nomi / yozuv
                </label>
                <input
                  id="qr-label-edit"
                  type="text"
                  className="setting-input"
                  value={item.label || ''}
                  onChange={(e) => onUpdateLabel(e.target.value)}
                  placeholder="Nomini kiriting"
                  maxLength={100}
                />
              </div>
            )}

            <div className="setting-group">
              <span className="setting-label">Kod rangi</span>
              <div className="swatch-row">
                {COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`swatch ${fgColor === preset.value ? 'is-active' : ''}`}
                    style={{ backgroundColor: preset.value }}
                    onClick={() => setFgColor(preset.value)}
                    title={preset.label}
                    aria-label={`${preset.label} rangi`}
                  />
                ))}
              </div>
            </div>

            <div className="setting-group">
              <label className="setting-label" htmlFor="qr-error-level">
                Xato tuzatish darajasi
              </label>
              <select
                id="qr-error-level"
                className="setting-select"
                value={errorLevel}
                onChange={(e) => setErrorLevel(e.target.value)}
              >
                {ERROR_LEVELS.map((lvl) => (
                  <option key={lvl.id} value={lvl.id}>
                    {lvl.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="setting-group">
              <label className="setting-label" htmlFor="qr-preview-size">
                QR-kod o‘lchami
              </label>
              <select
                id="qr-preview-size"
                className="setting-select"
                value={previewSize}
                onChange={(e) => setPreviewSize(Number(e.target.value))}
              >
                {PREVIEW_SIZES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.id} px)
                  </option>
                ))}
              </select>
            </div>

            <div className="setting-group">
              <label className="setting-label" htmlFor="qr-export-size">
                PNG o‘lchami (yuklash)
              </label>
              <select
                id="qr-export-size"
                className="setting-select"
                value={exportSize}
                onChange={(e) => setExportSize(Number(e.target.value))}
              >
                {EXPORT_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size} × {size} px
                  </option>
                ))}
              </select>
            </div>

            <label className="setting-checkbox">
              <input
                type="checkbox"
                checked={includeCaption}
                onChange={(e) => setIncludeCaption(e.target.checked)}
              />
              <span>PNG rasmiga fayl nomini yozib qo‘shish</span>
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
