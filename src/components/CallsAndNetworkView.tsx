import {
  Check,
  Copy,
  Phone,
  RefreshCw,
  Server,
  ShieldCheck,
  Video,
  Wifi,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { fetchRtcConfig, fetchServerHealth } from '../lib/api';
import type { ConnectionStatus } from '../lib/wsClient';
import type { CallLog, RtcConfigResponse, ServerHealthResponse } from '../types';

interface CallsHistoryViewProps {
  callLogs: CallLog[];
  onRedial: (roomId: string, mode: 'audio' | 'video') => void;
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const statusLabels: Record<CallLog['status'], string> = {
  ringing: 'Sonando',
  active: 'En curso',
  ended: 'Finalizada',
  missed: 'Perdida',
  rejected: 'Rechazada',
};

export function CallsHistoryView({ callLogs, onRedial }: CallsHistoryViewProps) {
  return (
    <div className="h-full overflow-y-auto bg-white p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="border-b border-slate-200 pb-4">
          <h2 className="text-lg font-semibold text-slate-900">Historial de llamadas</h2>
          <p className="text-xs text-slate-500 mt-1">
            Registro sincronizado desde nuestro servidor de señalización WebSocket.
          </p>
        </div>

        {callLogs.length === 0 ? (
          <div className="border border-slate-200 rounded-xl p-10 text-center bg-slate-50/50">
            <Phone className="h-7 w-7 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-800">Sin llamadas registradas aún</p>
            <p className="text-xs text-slate-500 mt-1">
              Inicia una llamada de voz o videollamada desde cualquier sala para ver aquí su estado
              y duración real.
            </p>
          </div>
        ) : (
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">Sala / Tipo</th>
                    <th className="py-2.5 px-4">Iniciada por</th>
                    <th className="py-2.5 px-4">Estado</th>
                    <th className="py-2.5 px-4 text-right">Duración</th>
                    <th className="py-2.5 px-4 text-right">Fecha</th>
                    <th className="py-2.5 px-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {callLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          {log.mode === 'video' ? (
                            <Video className="h-3.5 w-3.5 text-[#1D4ED8]" />
                          ) : (
                            <Phone className="h-3.5 w-3.5 text-slate-600" />
                          )}
                          <span className="font-medium text-slate-900">{log.roomName}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{log.initiatorName}</td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {statusLabels[log.status]}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700">
                        {formatDuration(log.durationSec)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-500">
                        {new Date(log.startedAt).toLocaleString('es-MX', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onRedial(log.roomId, log.mode)}
                          className="text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
                        >
                          Unirse
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface NetworkArchitectureViewProps {
  token: string;
  wsStatus: ConnectionStatus;
}

interface IceProbeResult {
  running: boolean;
  types: string[];
  elapsedMs: number | null;
  error: string | null;
}

export function NetworkArchitectureView({ token, wsStatus }: NetworkArchitectureViewProps) {
  const [health, setHealth] = useState<ServerHealthResponse | null>(null);
  const [rtcConfig, setRtcConfig] = useState<RtcConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [iceProbe, setIceProbe] = useState<IceProbeResult>({
    running: false,
    types: [],
    elapsedMs: null,
    error: null,
  });

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [h, r] = await Promise.all([fetchServerHealth(), fetchRtcConfig(token)]);
      setHealth(h);
      setRtcConfig(r);
    } catch {
      // Keep last values on transient error
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const runIceTest = () => {
    if (!rtcConfig) return;
    setIceProbe({ running: true, types: [], elapsedMs: null, error: null });
    const started = performance.now();
    const foundTypes = new Set<string>();

    try {
      const pc = new RTCPeerConnection({ iceServers: rtcConfig.iceServers });
      pc.createDataChannel('probe');

      const finish = () => {
        pc.close();
        setIceProbe({
          running: false,
          types: Array.from(foundTypes),
          elapsedMs: Math.round(performance.now() - started),
          error:
            foundTypes.size === 0
              ? 'No se recibieron candidatos ICE. Verifica red o servidor STUN/TURN.'
              : null,
        });
      };

      const timeout = setTimeout(finish, 3500);

      pc.onicecandidate = (evt) => {
        if (!evt.candidate) {
          clearTimeout(timeout);
          finish();
          return;
        }
        const match = evt.candidate.candidate.match(/\btyp\s+(host|srflx|prflx|relay)\b/);
        if (match) foundTypes.add(match[1]);
      };

      void pc.createOffer().then((offer) => pc.setLocalDescription(offer));
    } catch {
      setIceProbe({
        running: false,
        types: [],
        elapsedMs: null,
        error: 'Este navegador no permitió crear la prueba WebRTC.',
      });
    }
  };

  const copyCommand = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCmd(id);
      setTimeout(() => setCopiedCmd(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const dockerCmd = 'docker compose --profile turn up -d --build';
  const cloudRunCmd =
    'gcloud run deploy enlace-server --source . --port 3000 --allow-unauthenticated --session-affinity';

  const wsLabel =
    wsStatus === 'connected'
      ? 'Conectado'
      : wsStatus === 'reconnecting'
        ? 'Reconectando'
        : wsStatus === 'connecting'
          ? 'Conectando'
          : 'Desconectado';

  return (
    <div className="h-full overflow-y-auto bg-white p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex items-start justify-between gap-4 flex-wrap border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Arquitectura de red y servidor en la nube
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Señalización WebSocket propia, negociación WebRTC mesh y soporte STUN/TURN con Coturn.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar estado
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 bg-slate-50/40">
          <div className="p-4">
            <p className="text-xs text-slate-500">WebSocket /ws</p>
            <p className="text-base font-semibold text-slate-900 mt-1">{wsLabel}</p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
              {health ? `${health.activeConnections} conexiones` : '—'}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs text-slate-500">Salas y llamadas</p>
            <p className="text-base font-semibold text-slate-900 font-mono tabular-nums mt-1">
              {health ? `${health.activeRooms} / ${health.activeCalls}` : '—'}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Activas en servidor</p>
          </div>
          <div className="p-4">
            <p className="text-xs text-slate-500">Relé TURN</p>
            <p className="text-base font-semibold text-slate-900 mt-1">
              {rtcConfig?.turnConfigured ? 'Configurado' : 'Solo STUN'}
            </p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
              {rtcConfig ? `${rtcConfig.stunCount} STUN · ${rtcConfig.turnCount} TURN` : '—'}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs text-slate-500">Entorno nube</p>
            <p className="text-base font-semibold text-slate-900 mt-1 truncate">
              {health ? health.regionHint : '—'}
            </p>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
              {health ? `Node ${health.nodeVersion} · ${health.uptimeSeconds}s` : '—'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-[#1D4ED8]" />
              <h3 className="text-sm font-semibold text-slate-900">
                Topología WebRTC + Señalización WebSocket
              </h3>
            </div>

            <svg
              viewBox="0 0 600 220"
              className="w-full h-auto bg-slate-50 border border-slate-200/80 rounded-lg"
              role="img"
              aria-label="Topología de servidor propio WebSocket, STUN, TURN y flujo P2P WebRTC"
            >
              <rect x="20" y="84" width="126" height="54" rx="8" fill="#FFFFFF" stroke="#CBD5E1" />
              <text x="83" y="107" textAnchor="middle" fill="#0F172A" fontSize="12" fontWeight="600">
                Cliente Web A
              </text>
              <text x="83" y="124" textAnchor="middle" fill="#64748B" fontSize="10">
                RTCPeerConnection
              </text>

              <rect x="454" y="84" width="126" height="54" rx="8" fill="#FFFFFF" stroke="#CBD5E1" />
              <text x="517" y="107" textAnchor="middle" fill="#0F172A" fontSize="12" fontWeight="600">
                Cliente Web B
              </text>
              <text x="517" y="124" textAnchor="middle" fill="#64748B" fontSize="10">
                RTCPeerConnection
              </text>

              <rect x="214" y="16" width="172" height="54" rx="8" fill="#0F172A" />
              <text x="300" y="39" textAnchor="middle" fill="#FFFFFF" fontSize="12" fontWeight="600">
                Express + WS /ws
              </text>
              <text x="300" y="56" textAnchor="middle" fill="#CBD5E1" fontSize="10">
                SDP · ICE · Auth · Gmail API
              </text>

              <rect x="214" y="150" width="172" height="54" rx="8" fill="#FFFFFF" stroke="#94A3B8" strokeDasharray="4 3" />
              <text x="300" y="173" textAnchor="middle" fill="#0F172A" fontSize="12" fontWeight="600">
                STUN / TURN (Coturn)
              </text>
              <text x="300" y="190" textAnchor="middle" fill="#64748B" fontSize="10">
                Puertos 3478 / 5349 / UDP
              </text>

              <line x1="146" y1="96" x2="214" y2="48" stroke="#1D4ED8" strokeWidth="1.6" />
              <line x1="454" y1="96" x2="386" y2="48" stroke="#1D4ED8" strokeWidth="1.6" />
              <line x1="146" y1="126" x2="214" y2="174" stroke="#64748B" strokeWidth="1.2" strokeDasharray="3 3" />
              <line x1="454" y1="126" x2="386" y2="174" stroke="#64748B" strokeWidth="1.2" strokeDasharray="3 3" />
              <line x1="146" y1="111" x2="454" y2="111" stroke="#0F766E" strokeWidth="2" />

              <text x="300" y="105" textAnchor="middle" fill="#0F766E" fontSize="10" fontWeight="600">
                Audio / Video / Pantalla (DTLS-SRTP cifrado)
              </text>
            </svg>

            <div className="space-y-2 text-xs text-slate-600 leading-relaxed">
              <p>
                <span className="font-semibold text-slate-900">1. Señalización segura:</span> cada
                conexión WebSocket en <span className="font-mono">/ws</span> valida el token de
                Google en el servidor antes de permitir acceso a salas o relé SDP/ICE.
              </p>
              <p>
                <span className="font-semibold text-slate-900">2. Resolución de colisiones:</span>{' '}
                patrón polite/impolite por <span className="font-mono">connId</span> con cola de
                candidatos Trickle ICE para evitar fallos cuando dos personas se unen a la vez.
              </p>
              <p>
                <span className="font-semibold text-slate-900">3. Respaldo en nube:</span> define{' '}
                <span className="font-mono">TURN_URLS</span>,{' '}
                <span className="font-mono">TURN_USERNAME</span> y{' '}
                <span className="font-mono">TURN_CREDENTIAL</span> en tu servidor para atravesar
                firewalls corporativos y NAT estricto.
              </p>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-5">
            <div className="border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wifi className="h-4 w-4 text-[#1D4ED8]" />
                  <h3 className="text-sm font-semibold text-slate-900">Prueba ICE en navegador</h3>
                </div>
                <button
                  type="button"
                  onClick={runIceTest}
                  disabled={iceProbe.running || !rtcConfig}
                  className="h-8 px-3 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {iceProbe.running ? 'Probando...' : 'Probar red'}
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Verifica qué rutas ICE (host local, srflx STUN o relay TURN) alcanza tu dispositivo
                con la configuración actual del servidor.
              </p>
              {iceProbe.error && (
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                  {iceProbe.error}
                </p>
              )}
              {iceProbe.types.length > 0 && (
                <div className="text-xs font-mono tabular-nums text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  Rutas detectadas: {iceProbe.types.join(', ')}
                  {iceProbe.elapsedMs !== null ? ` · ${iceProbe.elapsedMs} ms` : ''}
                </div>
              )}
            </div>

            <div className="border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#1D4ED8]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Desplegar desde GitHub
                </h3>
              </div>

              <div>
                <p className="text-xs text-slate-600 mb-1.5">Docker + Coturn (servidor propio)</p>
                <div className="flex items-center gap-2 bg-slate-900 text-slate-100 rounded-lg px-3 py-2 font-mono text-[11px]">
                  <span className="truncate flex-1">{dockerCmd}</span>
                  <button
                    type="button"
                    onClick={() => void copyCommand('docker', dockerCmd)}
                    aria-label="Copiar comando Docker"
                    className="text-slate-300 hover:text-white shrink-0"
                  >
                    {copiedCmd === 'docker' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <p className="text-xs text-slate-600 mb-1.5">Google Cloud Run</p>
                <div className="flex items-center gap-2 bg-slate-900 text-slate-100 rounded-lg px-3 py-2 font-mono text-[11px]">
                  <span className="truncate flex-1">{cloudRunCmd}</span>
                  <button
                    type="button"
                    onClick={() => void copyCommand('cloudrun', cloudRunCmd)}
                    aria-label="Copiar comando Cloud Run"
                    className="text-slate-300 hover:text-white shrink-0"
                  >
                    {copiedCmd === 'cloudrun' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
