import { X } from 'lucide-react';
import type { Lang } from '@shared/i18n';

interface ReceiptModalProps {
  imageUrl: string | null;
  lang?: Lang;
  onClose: () => void;
}

export function ReceiptModal({ imageUrl, lang = 'en', onClose }: ReceiptModalProps) {
  if (!imageUrl) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'hi' ? 'बिल / रसीद फोटो' : 'Bill / Receipt Photo'}
      onClick={onClose}
    >
      <div
        className="relative max-w-lg w-full bg-white rounded-2xl overflow-hidden border-2 border-[#E2DFD7]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 bg-[#1E293B] text-white">
          <span className="font-semibold text-sm">
            {lang === 'hi' ? 'बिल / रसीद फोटो' : 'Bill / Receipt Photo'}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt preview"
            className="min-h-11 min-w-11 flex items-center justify-center rounded-xl hover:bg-slate-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="bg-slate-100 p-2 flex items-center justify-center max-h-[75dvh]">
          <img
            src={imageUrl}
            alt="Uploaded bill receipt"
            className="max-h-[70dvh] w-auto rounded-lg object-contain"
          />
        </div>
      </div>
    </div>
  );
}
