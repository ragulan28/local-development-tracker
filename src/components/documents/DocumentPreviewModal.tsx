import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Save,
  X,
} from 'lucide-react';
import { apiDownloadFile, apiFetch } from '../../lib/api-client.ts';
import { DOCUMENT_TEMPLATES_UI, TRANSLATIONS } from '../../lib/i18n.ts';
import { DocumentFormat, GeneratedDocumentDTO, LanguageCode } from '../../types/app.ts';

interface DocumentPreviewModalProps {
  document: GeneratedDocumentDTO;
  language: LanguageCode;
  onClose: () => void;
  onRevised: (newDoc: GeneratedDocumentDTO) => void;
}

export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
  document: doc,
  language,
  onClose,
  onRevised,
}) => {
  const t = TRANSLATIONS[language];
  const [title, setTitle] = useState(doc.title);
  const [content, setContent] = useState(doc.contentSnapshot);
  const [saving, setSaving] = useState(false);
  const [downloadingFormat, setDownloadingFormat] = useState<DocumentFormat | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    setTitle(doc.title);
    setContent(doc.contentSnapshot);
    setFeedback(null);
  }, [doc.id, doc.title, doc.contentSnapshot]);

  const hasChanges = title.trim() !== doc.title || content !== doc.contentSnapshot;
  const templateLabel =
    DOCUMENT_TEMPLATES_UI.find((item) => item.key === doc.templateKey)?.labels[language] ||
    doc.templateKey;

  const handleSaveRevision = async () => {
    if (!hasChanges || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ document: GeneratedDocumentDTO }>(
        `/api/documents/${doc.id}/revise`,
        {
          method: 'POST',
          body: {
            title: title.trim(),
            contentSnapshot: content,
            format: doc.format,
          },
        }
      );
      onRevised(res.document);
      setFeedback({
        type: 'success',
        text: `Saved corrected document as version v${res.document.version}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save revised version.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = async (format: DocumentFormat) => {
    setDownloadingFormat(format);
    setFeedback(null);
    try {
      await apiDownloadFile(
        `/api/documents/${doc.id}/download?format=${format}`,
        `GramaVoice_Document_v${doc.version}.${format.toLowerCase()}`
      );
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : `Could not download ${format}.`,
      });
    } finally {
      setDownloadingFormat(null);
    }
  };

  // Safe iframe print flow (never uses window.open; renders full Unicode Tamil/Sinhala typography cleanly)
  const handlePrintUnicodePdf = () => {
    const iframe = window.document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    window.document.body.appendChild(iframe);

    const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!iframeDoc) {
      iframe.remove();
      return;
    }

    const escapedTitle = title
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const escapedContent = content
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    iframeDoc.open();
    iframeDoc.write(`<!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${escapedTitle}</title>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Noto+Sans+Sinhala:wght@400;600;700&family=Noto+Sans+Tamil:wght@400;600;700&display=swap" />
          <style>
            @page { margin: 20mm; }
            body {
              font-family: 'Inter', 'Noto Sans Tamil', 'Noto Sans Sinhala', sans-serif;
              color: #0f172a;
              line-height: 1.65;
              font-size: 11pt;
              margin: 0;
            }
            .brand { color: #8a0032; font-weight: 700; font-size: 13pt; margin-bottom: 4px; }
            h1 { font-size: 15pt; margin: 0 0 6px 0; color: #0f172a; }
            .meta { color: #475569; font-size: 9pt; margin-bottom: 14px; padding-bottom: 10px; border-bottom: 1px solid #cbd5e1; }
            pre { white-space: pre-wrap; font-family: inherit; margin: 0; font-size: 10.5pt; }
          </style>
        </head>
        <body>
          <div class="brand">GramaVoice</div>
          <h1>${escapedTitle}</h1>
          <div class="meta">${templateLabel} &middot; v${doc.version} &middot; ${doc.language.toUpperCase()} &middot; ${new Date(
      doc.createdAt
    ).toLocaleDateString()}</div>
          <pre>${escapedContent}</pre>
        </body>
      </html>`);
    iframeDoc.close();

    window.setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      window.setTimeout(() => iframe.remove(), 1500);
    }, 350);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={doc.title}
    >
      <div className="flex max-h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl border border-rose-200/80 bg-white shadow-xl sm:max-h-[92vh] sm:rounded-xl">
        {/* Header */}
        <div className="border-b border-slate-200 px-4 pb-3.5 pt-2.5 sm:px-6 sm:py-4">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold text-slate-900">{doc.title}</h2>
              <p className="mt-1 truncate font-mono text-xs text-slate-500 tabular-nums">
                {templateLabel} · v{doc.version} · {doc.format} · {doc.language.toUpperCase()} ·{' '}
                {new Date(doc.createdAt).toLocaleString()}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm ${
                feedback.type === 'error'
                  ? 'border-red-200 bg-red-50 text-red-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              {feedback.type === 'success' && (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {doc.missingFields && doc.missingFields.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 sm:p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                <span>{t.chat.missingInfoHeading}</span>
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-900/90">
                {doc.missingFields.map((item, idx) => (
                  <li key={`${idx}-${item.slice(0, 16)}`}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Document Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3.5 text-sm font-medium text-slate-900 focus:border-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-700/20"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Editable Document Content (saves as v{doc.version + 1})
              </label>
              <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                {content.length.toLocaleString()} chars
              </span>
            </div>
            <textarea
              rows={11}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50/40 p-3 font-sans text-sm leading-relaxed text-slate-900 focus:border-rose-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-700/20 sm:p-3.5"
            />
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="flex flex-col gap-2.5 border-t border-slate-200 bg-slate-50 px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6 sm:py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasChanges || saving}
              onClick={handleSaveRevision}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 sm:min-h-[42px] sm:flex-initial"
            >
              <Save className="h-4 w-4 shrink-0" />
              <span className="truncate">
                {saving ? 'Saving...' : `${t.chat.saveRevisedVersion} (v${doc.version + 1})`}
              </span>
            </button>
            <button
              type="button"
              onClick={handlePrintUnicodePdf}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 sm:min-h-[42px]"
            >
              <Printer className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">{t.chat.printUnicodePdf}</span>
            </button>
          </div>

          <div className="grid grid-cols-4 gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
            <button
              type="button"
              disabled={downloadingFormat !== null}
              onClick={() => handleDownload('PDF')}
              className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-lg bg-rose-800 px-2.5 text-xs font-semibold text-white hover:bg-rose-900 disabled:opacity-50 sm:px-3.5"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              {downloadingFormat === 'PDF' ? '...' : 'PDF'}
            </button>
            <button
              type="button"
              disabled={downloadingFormat !== null}
              onClick={() => handleDownload('DOCX')}
              className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 sm:px-3.5"
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              {downloadingFormat === 'DOCX' ? '...' : 'DOCX'}
            </button>
            <button
              type="button"
              disabled={downloadingFormat !== null}
              onClick={() => handleDownload('XLSX')}
              className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 sm:px-3.5"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
              {downloadingFormat === 'XLSX' ? '...' : 'XLSX'}
            </button>
            <button
              type="button"
              disabled={downloadingFormat !== null}
              onClick={() => handleDownload('CSV')}
              className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 sm:px-3.5"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-slate-700" />
              {downloadingFormat === 'CSV' ? '...' : 'CSV'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
