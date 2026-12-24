import { Link2, Mail, MessageSquare, Server, Video, WifiOff } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PWAInstallButton } from './PWAInstallButton';

interface SignedOutLandingProps {
  onSignIn: () => void;
  onLocalSignIn: (displayName: string) => void;
  onOpenDirectP2P: () => void;
  isSigningIn: boolean;
  isLocalSigningIn: boolean;
  notice: string | null;
}

export function SignedOutLanding({
  onSignIn,
  onLocalSignIn,
  onOpenDirectP2P,
  isSigningIn,
  isLocalSigningIn,
  notice,
}: SignedOutLandingProps) {
  const [showLocalForm, setShowLocalForm] = useState(false);
  const [localName, setLocalName] = useState('');

  const handleLocalSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = localName.trim();
    if (trimmed.length < 2) return;
    onLocalSignIn(trimmed);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8 border-b border-slate-200/80">
        <span
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Enlace
        </span>
        <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600">
          <span className="whitespace-nowrap shrink-0">Mensajería</span>
          <span className="whitespace-nowrap shrink-0">Llamadas y video</span>
          <span className="whitespace-nowrap shrink-0">Gmail</span>
          <span className="whitespace-nowrap shrink-0">Red local</span>
        </nav>
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={onSignIn}
            disabled={isSigningIn}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {isSigningIn ? 'Conectando...' : 'Iniciar sesión'}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-12 lg:py-20 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-slate-500 mb-4">
              Servidor propio · WebRTC y WebSockets · Gmail · Modo red local sin internet
            </p>
            <h1
              className="text-4xl lg:text-[44px] font-bold tracking-tight leading-[1.12] text-slate-900 mb-5"
              style={{ textWrap: 'balance' }}
            >
              Llamadas, videollamadas y mensajes con o sin internet.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl mb-8">
              Conecta tu cuenta de Gmail en la nube o entra en modo red local para comunicarte
              dentro del mismo Wi‑Fi sin salida a internet. Además puedes instalar Enlace como app
              y guardar mensajes pendientes cuando pierdas señal.
            </p>

            <div className="flex flex-wrap items-center gap-3 mb-4">
              <GoogleSignInButton
                onClick={onSignIn}
                disabled={isSigningIn || isLocalSigningIn}
                label={isSigningIn ? 'Abriendo acceso de Google...' : 'Iniciar sesión con Google'}
              />
              <button
                type="button"
                onClick={() => setShowLocalForm((v) => !v)}
                disabled={isSigningIn || isLocalSigningIn}
                className="h-11 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-800 flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <WifiOff className="h-4 w-4 text-slate-600" />
                Red local (sin internet)
              </button>
              <button
                type="button"
                onClick={onOpenDirectP2P}
                className="h-11 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-800 flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <Link2 className="h-4 w-4 text-[#1D4ED8]" />
                P2P sin servidor
              </button>
            </div>

            {showLocalForm && (
              <form
                onSubmit={handleLocalSubmit}
                className="mt-2 p-4 bg-white border border-slate-200 rounded-xl max-w-md space-y-3"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tu nombre en la red local
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={40}
                    value={localName}
                    onChange={(e) => setLocalName(e.target.value)}
                    placeholder="Ej. Juan Carlos"
                    className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Ideal para Wi‑Fi o hotspot local sin internet: habilita chat, voz y videollamadas
                  directas por LAN con el servidor de Enlace. Gmail se desactiva en este modo.
                </p>
                <button
                  type="submit"
                  disabled={isLocalSigningIn || localName.trim().length < 2}
                  className="h-9 px-4 text-xs font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {isLocalSigningIn ? 'Entrando...' : 'Entrar sin Google'}
                </button>
              </form>
            )}

            {notice && (
              <div
                role="alert"
                className="mt-3 p-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg max-w-md"
              >
                {notice}
              </div>
            )}

            <p className="mt-4 text-xs text-slate-500 max-w-md">
              Con Google solicitamos permiso para leer correos y enviar invitaciones en Gmail solo
              cuando tú lo confirmes. Los tokens de acceso viven únicamente en memoria.
            </p>
          </div>

          <div className="lg:col-span-6 flex flex-col justify-center">
            <div className="bg-white border border-slate-200 rounded-xl p-6 lg:p-8 flex flex-col gap-6">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Arquitectura híbrida: nube y red local sin internet
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Lista para desplegar en GitHub, Docker, Cloud Run o un router Wi‑Fi local
                </p>
              </div>

              <svg
                viewBox="0 0 520 196"
                className="w-full h-auto bg-slate-50 border border-slate-200/80 rounded-lg"
                role="img"
                aria-label="Diagrama de red WebRTC y servidor de señalización WebSocket"
              >
                <rect x="20" y="72" width="110" height="52" rx="8" fill="#FFFFFF" stroke="#CBD5E1" />
                <text x="75" y="95" textAnchor="middle" fill="#0F172A" fontSize="12" fontWeight="600">
                  Teléfono A
                </text>
                <text x="75" y="112" textAnchor="middle" fill="#64748B" fontSize="10">
                  Wi‑Fi LAN / 4G / 5G
                </text>

                <rect x="390" y="72" width="110" height="52" rx="8" fill="#FFFFFF" stroke="#CBD5E1" />
                <text x="445" y="95" textAnchor="middle" fill="#0F172A" fontSize="12" fontWeight="600">
                  Teléfono B
                </text>
                <text x="445" y="112" textAnchor="middle" fill="#64748B" fontSize="10">
                  Wi‑Fi LAN / 4G / 5G
                </text>

                <rect x="195" y="18" width="130" height="50" rx="8" fill="#0F172A" />
                <text x="260" y="40" textAnchor="middle" fill="#FFFFFF" fontSize="12" fontWeight="600">
                  Servidor Enlace
                </text>
                <text x="260" y="56" textAnchor="middle" fill="#CBD5E1" fontSize="10">
                  LAN o Nube · WS /ws
                </text>

                <rect x="195" y="130" width="130" height="48" rx="8" fill="#FFFFFF" stroke="#94A3B8" strokeDasharray="4 3" />
                <text x="260" y="151" textAnchor="middle" fill="#0F172A" fontSize="11" fontWeight="600">
                  Sin internet: host LAN
                </text>
                <text x="260" y="166" textAnchor="middle" fill="#64748B" fontSize="10">
                  Con nube: STUN / TURN
                </text>

                <line x1="130" y1="84" x2="195" y2="48" stroke="#1D4ED8" strokeWidth="1.6" />
                <line x1="390" y1="84" x2="325" y2="48" stroke="#1D4ED8" strokeWidth="1.6" />
                <line x1="130" y1="110" x2="195" y2="152" stroke="#64748B" strokeWidth="1.2" strokeDasharray="3 3" />
                <line x1="390" y1="110" x2="325" y2="152" stroke="#64748B" strokeWidth="1.2" strokeDasharray="3 3" />
                <line x1="130" y1="98" x2="390" y2="98" stroke="#0F766E" strokeWidth="1.8" />

                <text x1="260" y="93" textAnchor="middle" fill="#0F766E" fontSize="9.5" fontWeight="600">
                  Flujo directo cifrado (WebRTC DTLS/SRTP)
                </text>
              </svg>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                <div className="flex items-start gap-3">
                  <WifiOff className="h-4 w-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">LAN sin internet</p>
                    <p className="text-xs text-slate-500 mt-0.5">Conexión directa sin STUN externo.</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <MessageSquare className="h-4 w-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">Cola offline PWA</p>
                    <p className="text-xs text-slate-500 mt-0.5">Envía mensajes al recuperar red.</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Video className="h-4 w-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">Voz, video y pantalla</p>
                    <p className="text-xs text-slate-500 mt-0.5">Compatible con 4G/5G y Wi‑Fi local.</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Mail className="h-4 w-4 text-[#1D4ED8] mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-slate-900">Gmail opcional</p>
                    <p className="text-xs text-slate-500 mt-0.5">Disponible al iniciar con Google.</p>
                  </div>
                </div>
              </div>
              <div className="hidden" aria-hidden="true">
                <Server />
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
