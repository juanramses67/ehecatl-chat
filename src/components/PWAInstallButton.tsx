import { Download, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`flex items-center justify-center gap-2 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 ${
          compact
            ? 'h-8 px-2.5 text-xs text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 w-full'
            : 'h-10 px-4 text-xs text-slate-800 bg-white border border-slate-300 hover:bg-slate-50'
        }`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        Instalar app
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`flex items-center justify-center gap-2 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 ${
            compact
              ? 'h-8 px-2.5 text-xs text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 w-full'
              : 'h-10 px-4 text-xs text-slate-800 bg-white border border-slate-300 hover:bg-slate-50'
          }`}
        >
          <Download className="h-3.5 w-3.5 shrink-0" />
          Instalar en iPhone
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Instalar Enlace en iPhone o iPad"
          >
            <div className="w-full max-w-sm rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Instalar en iPhone o iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Cerrar"
                  className="p-1 rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="text-sm text-slate-600 space-y-2 list-decimal list-inside">
                <li>
                  Toca el botón <strong className="text-slate-900">Compartir</strong> en la barra de
                  Safari.
                </li>
                <li>
                  Elige <strong className="text-slate-900">Agregar a pantalla de inicio</strong>.
                </li>
                <li>
                  Ábrela desde tu pantalla de inicio para usarla con caché sin conexión.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full h-9 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 transition-colors"
              >
                Entendido
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
