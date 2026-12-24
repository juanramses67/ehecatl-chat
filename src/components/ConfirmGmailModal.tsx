import { AlertCircle, Mail, X } from 'lucide-react';
import type { PendingGmailConfirmation } from '../types';

interface ConfirmGmailModalProps {
  pending: PendingGmailConfirmation | null;
  sending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmGmailModal({
  pending,
  sending,
  onCancel,
  onConfirm,
}: ConfirmGmailModalProps) {
  if (!pending) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-gmail-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Mail className="h-4 w-4 text-[#1D4ED8]" />
            <h3 id="confirm-gmail-title" className="text-sm font-semibold text-slate-900">
              Confirmar envío desde Gmail
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={sending}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
            <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <p>
              {pending.contextLabel ||
                'Este correo se enviará usando tu cuenta real de Gmail. Revisa los datos antes de confirmar.'}
            </p>
          </div>

          <div className="space-y-2.5 text-sm border border-slate-200 rounded-lg p-4 bg-slate-50/70">
            <div className="flex gap-3">
              <span className="text-xs font-medium text-slate-500 w-16 shrink-0 pt-0.5">Para</span>
              <span className="text-slate-900 font-medium break-all">{pending.to}</span>
            </div>
            <div className="flex gap-3 pt-2 border-t border-slate-200/70">
              <span className="text-xs font-medium text-slate-500 w-16 shrink-0 pt-0.5">Asunto</span>
              <span className="text-slate-900">{pending.subject}</span>
            </div>
            <div className="pt-2 border-t border-slate-200/70">
              <span className="text-xs font-medium text-slate-500 block mb-1.5">Mensaje</span>
              <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700 max-h-48 overflow-y-auto leading-relaxed">
                {pending.body}
              </pre>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={sending}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={sending}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] transition-colors whitespace-nowrap disabled:opacity-60"
          >
            {sending ? 'Enviando...' : 'Confirmar y enviar'}
          </button>
        </div>
      </div>
    </div>
  );
}
