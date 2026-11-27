import React, { useEffect, useState } from 'react';
import { Image as ImageIcon, X } from 'lucide-react';
import { apiFetchBlobUrl } from '../../lib/api-client.ts';
import { ProjectAttachmentDTO } from '../../types/app.ts';

interface ProjectPhotoThumbProps {
  photo: ProjectAttachmentDTO;
  compact?: boolean;
}

export const ProjectPhotoThumb: React.FC<ProjectPhotoThumbProps> = ({
  photo,
  compact = false,
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    apiFetchBlobUrl(`/api/attachments/${photo.id}`)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setSrc(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [photo.id]);

  return (
    <>
      <button
        type="button"
        onClick={() => src && setLightboxOpen(true)}
        className={`group relative overflow-hidden rounded-lg border border-slate-200 bg-slate-100 text-left transition-colors hover:border-rose-400 ${
          compact ? 'h-20 w-24' : 'h-32 w-full'
        }`}
      >
        {src ? (
          <img
            src={src}
            alt={photo.caption || photo.fileName}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-[11px] text-slate-400">
            <ImageIcon className="h-4 w-4" />
            <span>{failed ? 'Unavailable' : 'Loading...'}</span>
          </div>
        )}
        {!compact && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/75 via-slate-950/35 to-transparent px-2.5 py-1.5 text-[11px] text-white">
            <div className="truncate font-medium">{photo.caption || photo.fileName}</div>
            <div className="truncate text-[10px] text-slate-200">
              {photo.uploadedByName} · {new Date(photo.createdAt).toLocaleDateString()}
            </div>
          </div>
        )}
      </button>

      {lightboxOpen && src && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900">
                  {photo.caption || photo.fileName}
                </div>
                <div className="text-xs text-slate-500">
                  Uploaded by {photo.uploadedByName} ·{' '}
                  {new Date(photo.createdAt).toLocaleString()} ·{' '}
                  {(photo.sizeBytes / 1024).toFixed(0)} KB
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex max-h-[76vh] items-center justify-center bg-slate-950 p-2">
              <img
                src={src}
                alt={photo.caption || photo.fileName}
                className="max-h-[72vh] max-w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
