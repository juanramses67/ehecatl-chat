import {
  Activity,
  Check,
  Copy,
  Mail,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RemotePeerView } from '../lib/webrtc';
import type { AppUser, CallMode, RtcPeerStats } from '../types';
import { Avatar } from './Avatar';

interface VideoTileProps {
  stream: MediaStream | null;
  name: string;
  email: string;
  photoURL?: string | null;
  muted?: boolean;
  isLocal?: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing?: boolean;
  connectionState?: string;
}

function VideoTile({
  stream,
  name,
  email,
  photoURL,
  muted = false,
  isLocal = false,
  micEnabled,
  cameraEnabled,
  screenSharing = false,
  connectionState,
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hasVideoTrack = Boolean(
    stream && stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled)
  );

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (stream) {
      el.play().catch(() => {
        // Ignore autoplay promise rejection if muted not yet applied
      });
    }
  }, [stream, hasVideoTrack, cameraEnabled]);

  const showVideo = hasVideoTrack && (cameraEnabled || screenSharing);

  return (
    <div className="relative bg-slate-900 border border-slate-700/80 rounded-xl overflow-hidden flex items-center justify-center min-h-[220px] aspect-video">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        className={`w-full h-full object-cover ${isLocal && !screenSharing ? 'scale-x-[-1]' : ''} ${
          showVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {!showVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gradient-to-b from-slate-800/40 to-slate-950/70">
          <Avatar name={name} src={photoURL} size="xl" />
          <div className="text-center px-4">
            <p className="text-sm font-semibold text-white">{isLocal ? `${name} (Tú)` : name}</p>
            <p className="text-xs text-slate-400 mt-0.5">{email}</p>
          </div>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-white truncate">
            {isLocal ? `${name} (Tú)` : name}
            {screenSharing ? ' · Compartiendo pantalla' : ''}
            {!isLocal && connectionState && connectionState !== 'connected'
              ? ` · ${connectionState === 'connecting' ? 'Conectando' : connectionState}`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 text-slate-200">
          {!micEnabled && <MicOff className="h-3.5 w-3.5 text-rose-400" />}
          {!cameraEnabled && !screenSharing && <VideoOff className="h-3.5 w-3.5 text-slate-400" />}
        </div>
      </div>
    </div>
  );
}

interface CallStageProps {
  roomId: string;
  roomName: string;
  mode: CallMode;
  currentUser: AppUser;
  localStream: MediaStream | null;
  remotePeers: RemotePeerView[];
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  rtcStats: RtcPeerStats[];
  turnConfigured: boolean;
  notice: string | null;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  onHangup: () => void;
  onInviteViaGmail: () => void;
  onDismissNotice: () => void;
}

export function CallStage({
  roomId,
  roomName,
  mode,
  currentUser,
  localStream,
  remotePeers,
  micEnabled,
  cameraEnabled,
  screenSharing,
  rtcStats,
  turnConfigured,
  notice,
  onToggleMic,
  onToggleCamera,
  onToggleScreenShare,
  onHangup,
  onInviteViaGmail,
  onDismissNotice,
}: CallStageProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copied, setCopied] = useState(false);
  const [showStats, setShowStats] = useState(false);

  useEffect(() => {
    setElapsedSec(0);
    const id = setInterval(() => setElapsedSec((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, [roomId]);

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');

  const handleCopyInvite = async () => {
    const link = `${window.location.origin}/?room=${encodeURIComponent(roomId)}&joinCall=${mode}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API blocked
    }
  };

  const totalCount = 1 + remotePeers.length;
  const gridClass =
    totalCount === 1
      ? 'grid-cols-1 max-w-3xl mx-auto'
      : totalCount === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : totalCount <= 4
          ? 'grid-cols-1 md:grid-cols-2'
          : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3';

  return (
    <div className="flex flex-col h-full bg-[#0F172A] text-white">
      <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-white truncate">{roomName}</h2>
          <p className="text-xs text-slate-400 tabular-nums mt-0.5">
            {mode === 'video' ? 'Videollamada' : 'Llamada de voz'} · {mins}:{secs} · {totalCount}{' '}
            {totalCount === 1 ? 'participante' : 'participantes'} ·{' '}
            {turnConfigured ? 'STUN + TURN' : 'STUN directo'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyInvite}
            className="h-9 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Enlace copiado' : 'Copiar enlace'}
          </button>
          <button
            type="button"
            onClick={onInviteViaGmail}
            className="h-9 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Mail className="h-3.5 w-3.5" />
            Invitar por Gmail
          </button>
          <button
            type="button"
            onClick={() => setShowStats((v) => !v)}
            aria-label="Estadísticas WebRTC"
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              showStats ? 'bg-[#1D4ED8] text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Red
          </button>
        </div>
      </div>

      {notice && (
        <div className="mx-5 mt-4 px-4 py-2.5 bg-amber-950/70 border border-amber-700/60 text-amber-100 text-xs rounded-lg flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="Cerrar aviso"
            className="text-amber-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-5 flex flex-col justify-center">
        <div className={`w-full grid ${gridClass} gap-4`}>
          <VideoTile
            stream={localStream}
            name={currentUser.displayName}
            email={currentUser.email}
            photoURL={currentUser.photoURL}
            muted
            isLocal
            micEnabled={micEnabled}
            cameraEnabled={cameraEnabled}
            screenSharing={screenSharing}
          />
          {remotePeers.map((entry) => (
            <VideoTile
              key={entry.connId}
              stream={entry.stream}
              name={entry.peer.displayName}
              email={entry.peer.email}
              photoURL={entry.peer.photoURL}
              micEnabled={entry.peer.micEnabled}
              cameraEnabled={entry.peer.cameraEnabled}
              screenSharing={entry.peer.screenSharing}
              connectionState={entry.connectionState}
            />
          ))}
        </div>

        {remotePeers.length === 0 && (
          <p className="text-center text-xs text-slate-400 mt-5">
            Esperando a otros participantes. Comparte el enlace de la sala o envía una invitación por
            Gmail para iniciar el flujo WebRTC.
          </p>
        )}

        {showStats && (
          <div className="mt-5 max-w-3xl w-full mx-auto bg-slate-900 border border-slate-700 rounded-xl p-4">
            <h3 className="text-xs font-semibold text-slate-200 mb-3">
              Telemetría WebRTC en vivo (getStats)
            </h3>
            {rtcStats.length === 0 ? (
              <p className="text-xs text-slate-400">
                Sin pares remotos conectados todavía. Cuando se una alguien verás latencia RTT,
                tasa de bits y ruta ICE (host / srflx / relay).
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono tabular-nums">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-1.5 pr-4 font-medium">Participante</th>
                      <th className="py-1.5 pr-4 font-medium">Estado</th>
                      <th className="py-1.5 pr-4 font-medium">Ruta ICE</th>
                      <th className="py-1.5 pr-4 font-medium text-right">RTT</th>
                      <th className="py-1.5 font-medium text-right">Entrada</th>
                    </tr>
                  </thead>
                  <tbody className="text-slate-200">
                    {rtcStats.map((st) => (
                      <tr key={st.connId} className="border-b border-slate-800/60 last:border-b-0">
                        <td className="py-2 pr-4 font-sans">{st.displayName}</td>
                        <td className="py-2 pr-4">{st.connectionState}</td>
                        <td className="py-2 pr-4">{st.candidateType}</td>
                        <td className="py-2 pr-4 text-right">
                          {st.rttMs !== null ? `${st.rttMs} ms` : '—'}
                        </td>
                        <td className="py-2 text-right">
                          {st.bitrateKbps !== null ? `${st.bitrateKbps} kbps` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="px-5 py-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-center gap-3 flex-wrap">
        <button
          type="button"
          onClick={onToggleMic}
          className={`h-11 px-4 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
            micEnabled
              ? 'bg-slate-800 hover:bg-slate-700 text-white'
              : 'bg-rose-600/90 hover:bg-rose-600 text-white'
          }`}
        >
          {micEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          {micEnabled ? 'Micrófono' : 'Silenciado'}
        </button>

        <button
          type="button"
          onClick={onToggleCamera}
          className={`h-11 px-4 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
            cameraEnabled
              ? 'bg-slate-800 hover:bg-slate-700 text-white'
              : 'bg-slate-700/60 hover:bg-slate-700 text-slate-300'
          }`}
        >
          {cameraEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
          {cameraEnabled ? 'Cámara' : 'Cámara apagada'}
        </button>

        <button
          type="button"
          onClick={onToggleScreenShare}
          className={`h-11 px-4 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap ${
            screenSharing
              ? 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
        >
          <MonitorUp className="h-4 w-4" />
          {screenSharing ? 'Dejar de compartir' : 'Compartir pantalla'}
        </button>

        <button
          type="button"
          onClick={onHangup}
          className="h-11 px-5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <PhoneOff className="h-4 w-4" />
          Finalizar
        </button>
      </div>
    </div>
  );
}
