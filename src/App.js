import React, { useEffect, useRef, useState } from 'react';
import './App.css';
import QrCard from './components/QrCard';
import {
  IconAlert,
  IconFile,
  IconGlobe,
  IconLink,
  IconQr,
  IconTrash,
  IconUpload,
} from './components/Icons';
import { uploadFileForPublicQr } from './services/uploadService';
import {
  formatDateTime,
  formatFileSize,
  isValidHttpUrl,
  normalizeUrl,
} from './utils/format';

const HISTORY_KEY = 'qrfile_history_v1';
const MAX_HISTORY_ITEMS = 10;

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) => item?.url && !/tmpfiles\.org/i.test(item.url)
    );
  } catch {
    return [];
  }
}

function saveHistory(items) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Xotira limitini e'tiborsiz qoldirish
  }
}

function App() {
  const [activeTab, setActiveTab] = useState('file'); // 'file' | 'link'
  const [isDragging, setIsDragging] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadSpeed, setUploadSpeed] = useState(0);
  const [uploadStatus, setUploadStatus] = useState('');
  const [error, setError] = useState('');
  const [currentItem, setCurrentItem] = useState(null);
  const [history, setHistory] = useState(() => loadHistory());

  const [urlInput, setUrlInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [fileLabelInput, setFileLabelInput] = useState('');

  const fileInputRef = useRef(null);
  const abortControllerRef = useRef(null);

  useEffect(() => {
    saveHistory(history);
  }, [history]);

  const addToHistory = (item) => {
    setHistory((prev) => {
      const filtered = prev.filter((entry) => entry.url !== item.url);
      return [item, ...filtered].slice(0, MAX_HISTORY_ITEMS);
    });
  };

  const handleFileSelected = async (file) => {
    if (!file) return;
    setError('');
    setUploadingFile(file);
    setUploadProgress(0);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await uploadFileForPublicQr(file, {
        onProgress: (percent, speed) => {
          setUploadProgress(percent);
          if (typeof speed === 'number') setUploadSpeed(speed);
        },
        onStatus: (status) => setUploadStatus(status),
        signal: controller.signal,
      });

      const customLabel = fileLabelInput.trim();
      const entry = {
        id: `${Date.now()}`,
        type: 'file',
        label: customLabel || file.name,
        size: file.size,
        url: result.url,
        provider: result.provider,
        expiresNote: result.expiresNote,
        createdAt: new Date().toISOString(),
      };

      setCurrentItem(entry);
      addToHistory(entry);
      setFileLabelInput('');
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'Faylni yuklab bo‘lmadi.');
      }
    } finally {
      abortControllerRef.current = null;
      setUploadingFile(null);
      setUploadProgress(0);
      setUploadSpeed(0);
      setUploadStatus('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleCancelUpload = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      handleFileSelected(file);
    }
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (event) => {
    event.preventDefault();
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsDragging(false);
    }
  };

  const handleCreateFromLink = (event) => {
    event.preventDefault();
    setError('');

    const normalized = normalizeUrl(urlInput);
    if (!isValidHttpUrl(normalized)) {
      setError('To‘g‘ri havola kiriting, masalan: https://example.com/fayl.pdf');
      return;
    }

    let fallbackLabel = normalized;
    try {
      const parsed = new URL(normalized);
      fallbackLabel =
        parsed.hostname.replace(/^www\./, '') +
        (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '');
    } catch {
      // fallback manzil bo'lib qoladi
    }

    const entry = {
      id: `${Date.now()}`,
      type: 'link',
      label: labelInput.trim() || fallbackLabel,
      size: 0,
      url: normalized,
      provider: '',
      expiresNote: 'QR-kod ko‘rsatilgan manzilni to‘g‘ridan-to‘g‘ri ochadi',
      createdAt: new Date().toISOString(),
    };

    setCurrentItem(entry);
    addToHistory(entry);
  };

  const handleReset = () => {
    setCurrentItem(null);
    setError('');
    setUrlInput('');
    setLabelInput('');
    setFileLabelInput('');
  };

  const handleUpdateLabel = (newLabel) => {
    setCurrentItem((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, label: newLabel };
      setHistory((hist) =>
        hist.map((entry) => (entry.id === updated.id ? updated : entry))
      );
      return updated;
    });
  };

  const handleSwitchTab = (tab) => {
    setActiveTab(tab);
    setError('');
  };

  const handleRemoveHistoryItem = (id) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearHistory = () => {
    setHistory([]);
  };

  return (
    <div className="page">
      <div className="container">
        <header className="header">
          <div className="brand">
            <div className="brand-mark">
              <IconQr size={20} />
            </div>
            <div>
              <h1 className="brand-title">QR File</h1>
              <p className="brand-subtitle">Fayldan universal QR-kod</p>
            </div>
          </div>
        </header>

        <main className="card">
          {!currentItem && (
            <div className="tabs" role="tablist" aria-label="QR-kod olish usuli">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'file'}
                className={`tab ${activeTab === 'file' ? 'is-active' : ''}`}
                onClick={() => handleSwitchTab('file')}
              >
                <IconUpload size={16} />
                <span>Fayl yuklash</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'link'}
                className={`tab ${activeTab === 'link' ? 'is-active' : ''}`}
                onClick={() => handleSwitchTab('link')}
              >
                <IconLink size={16} />
                <span>Havola orqali</span>
              </button>
            </div>
          )}

          <div className="card-body">
            {currentItem ? (
              <QrCard
                item={currentItem}
                onReset={handleReset}
                onUpdateLabel={handleUpdateLabel}
              />
            ) : activeTab === 'file' ? (
              <>
                {!uploadingFile && (
                  <div className="field" style={{ marginBottom: 14 }}>
                    <label className="field-label" htmlFor="file-label-input">
                      Fayl nomi (ixtiyoriy)
                    </label>
                    <input
                      id="file-label-input"
                      type="text"
                      className="text-input"
                      placeholder="Masalan: Piramit Tower loyihasi"
                      value={fileLabelInput}
                      onChange={(e) => setFileLabelInput(e.target.value)}
                      maxLength={100}
                    />
                  </div>
                )}

                {uploadingFile ? (
                  <div className="upload-state">
                    <div className="upload-row">
                      <div className="upload-file">
                        <div className="upload-file-icon">
                          <IconFile size={17} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="upload-file-name">
                            {uploadingFile.name}
                          </div>
                          <div className="upload-file-size">
                            {formatFileSize(uploadingFile.size)}
                          </div>
                        </div>
                      </div>
                      <span className="upload-percent">{uploadProgress}%</span>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{ width: `${Math.max(uploadProgress, 4)}%` }}
                      />
                    </div>
                    <div className="upload-footer">
                      <span>
                        {uploadStatus
                          ? uploadStatus
                          : uploadProgress >= 100
                          ? 'Fayl qayta ishlanmoqda va havola tayyorlanmoqda…'
                          : uploadSpeed > 0
                          ? `Tezkor yuklash: ${uploadSpeed.toFixed(1).replace('.', ',')} MB/s…`
                          : 'Fayl yuklanmoqda va QR-kod tayyorlanmoqda…'}
                      </span>
                      <button
                        type="button"
                        className="btn-text-danger"
                        onClick={handleCancelUpload}
                      >
                        Bekor qilish
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`dropzone ${isDragging ? 'is-dragging' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => fileInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                    onDrop={handleDrop}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="dropzone-input"
                      onChange={(e) => handleFileSelected(e.target.files?.[0])}
                    />
                    <div className="dropzone-icon">
                      <IconUpload size={22} />
                    </div>
                    <p className="dropzone-title">
                      Faylni shu yerga tashlang yoki qurilmadan tanlang
                    </p>
                    <p className="dropzone-desc">
                      Hujjatlar, PDF, rasm, video va arxivlar — cheklovsiz
                    </p>
                    <div className="dropzone-note">
                      <IconGlobe size={13} />
                      <span>
                        To‘g‘ridan-to‘g‘ri havola — skanerlaganda fayl reklamasiz darhol ochiladi
                      </span>
                    </div>
                  </div>
                )}

                {error && (
                  <div className="alert-error" role="alert">
                    <IconAlert size={16} />
                    <span>{error}</span>
                  </div>
                )}
              </>
            ) : (
              <form className="url-form" onSubmit={handleCreateFromLink}>
                <div className="field">
                  <label className="field-label" htmlFor="url-input">
                    Fayl yoki sahifa havolasi
                  </label>
                  <input
                    id="url-input"
                    type="text"
                    className="text-input"
                    placeholder="https://drive.google.com/..."
                    value={urlInput}
                    onChange={(e) => {
                      setUrlInput(e.target.value);
                      if (error) setError('');
                    }}
                    autoComplete="url"
                  />
                  <span className="field-hint">
                    Google Drive, Yandex Disk, Dropbox yoki istalgan saytdagi
                    doimiy havolani kiriting.
                  </span>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="label-input">
                    Nomi (ixtiyoriy)
                  </label>
                  <input
                    id="label-input"
                    type="text"
                    className="text-input"
                    placeholder="Masalan: Narxlar ro‘yxati 2026"
                    value={labelInput}
                    onChange={(e) => setLabelInput(e.target.value)}
                    maxLength={80}
                  />
                </div>

                <button type="submit" className="btn btn-primary btn-full">
                  <IconQr size={17} />
                  <span>QR-kod olish</span>
                </button>

                {error && (
                  <div className="alert-error" role="alert">
                    <IconAlert size={16} />
                    <span>{error}</span>
                  </div>
                )}
              </form>
            )}
          </div>
        </main>

        {history.length > 0 && (
          <section className="history" aria-label="Oxirgi QR-kodlar">
            <div className="history-header">
              <h2 className="history-title">Oxirgilari ({history.length})</h2>
              <button
                type="button"
                className="btn-text-danger"
                onClick={handleClearHistory}
              >
                Tozalash
              </button>
            </div>
            <div className="history-list">
              {history.map((entry) => (
                <div key={entry.id} className="history-item">
                  <button
                    type="button"
                    className="history-item-main"
                    onClick={() => {
                      setCurrentItem(entry);
                      setError('');
                    }}
                  >
                    <div className="history-item-icon">
                      {entry.type === 'file' ? (
                        <IconFile size={15} />
                      ) : (
                        <IconLink size={15} />
                      )}
                    </div>
                    <div className="history-item-text">
                      <div className="history-item-name">{entry.label}</div>
                      <div className="history-item-meta">
                        {formatDateTime(entry.createdAt)}
                        {entry.size > 0 ? ` • ${formatFileSize(entry.size)}` : ''}
                      </div>
                    </div>
                  </button>
                  <div className="history-item-actions">
                    <button
                      type="button"
                      className="icon-btn danger"
                      title="Tarixdan o‘chirish"
                      aria-label={`${entry.label} ni tarixdan o‘chirish`}
                      onClick={() => handleRemoveHistoryItem(entry.id)}
                    >
                      <IconTrash size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <footer className="footer">
          QR-kodni skanerlaganda fayl reklamasiz va oraliq sahifalarsiz
          to‘g‘ridan-to‘g‘ri ochiladi. Havola istalgan telefonda va tarmoqda
          ishlaydi.
        </footer>
      </div>
    </div>
  );
}

export default App;