import {
  ArrowLeft,
  Check,
  Copy,
  Link2,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Video,
  VideoOff,
  WifiOff,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

type P2PMode = 'text' | 'audio' | 'video';
type P2PRole = 'idle' | 'host' | 'guest';

interface DirectMessage {
  id: string;
  sender: 'self' | 'peer';
  text: string;
  createdAt: string;
}

interface EncodedSignal {
  t: 'o' | 'a';
  m: P2PMode;
  s: string;
}

function encodeSignal(payload: EncodedSignal): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeSignal(raw: string): EncodedSignal | null {
  try {
    const clean = raw.trim().replace(/\s+/g, '');
    const padded = clean.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<EncodedSignal>;
    if ((parsed.t === 'o' || parsed.t === 'a') && typeof parsed.s === 'string' && parsed.s.includes('v=0')) {
      const m: P2PMode =
        parsed.m === 'video' || parsed.m === 'audio' || parsed.m === 'text' ? parsed.m : 'text';
      return { t: parsed.t, m, s: parsed.s };
    }
    return null;
  } catch {
    return null;
  }
}

function waitForIceComplete(pc: RTCPeerConnection, timeoutMs = 2500): Promise<void> {
  if (pc.iceGatheringState === 'complete') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    }, timeoutMs);
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

interface DirectP2PViewProps {
  onBack?: () => void;
  standalone?: boolean;
}

export function DirectP2PView({ onBack, standalone = false }: DirectP2PViewProps) {
  const [role, setRole] = useState<P2PRole>('idle');
  const [mode, setMode] = useState<P2PMode>('video');
  const [step, setStep] = useState<'setup' | 'handshake' | 'connected'>('setup');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localCode, setLocalCode] = useState('');
  const [remoteCodeInput, setRemoteCodeInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [connState, setConnState] = useState<string>('nuevo');

  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [micEnabled, setMicEnabled] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [hasLocalStream, setHasLocalStream] = useState(false);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const cleanupConnection = () => {
    try {
      dcRef.current?.close();
    } catch {
      // ignore
    }
    dcRef.current = null;
    try {
      pcRef.current?.close();
    } catch {
      // ignore
    }
    pcRef.current = null;
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    remoteStreamRef.current = null;
    setHasLocalStream(false);
    setHasRemoteStream(false);
    setConnState('desconectado');
  };

  useEffect(() => {
    return () => {
      cleanupConnection();
    };
  }, []);

  const attachMediaToRefs = () => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      remoteVideoRef.current.play().catch(() => {});
    }
  };

  useEffect(() => {
    attachMediaToRefs();
  }, [step, hasLocalStream, hasRemoteStream]);

  const acquireMedia = async (targetMode: P2PMode): Promise<MediaStream | null> => {
    if (targetMode === 'text') return null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: targetMode === 'video' ? { width: { ideal: 960 }, height: { ideal: 540 } } : false,
      });
      localStreamRef.current = stream;
      setMicEnabled(stream.getAudioTracks().length > 0);
      setCameraEnabled(targetMode === 'video' && stream.getVideoTracks().length > 0);
      setHasLocalStream(true);
      return stream;
    } catch {
      if (targetMode === 'video') {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          localStreamRef.current = audioOnly;
          setMicEnabled(true);
          setCameraEnabled(false);
          setHasLocalStream(true);
          setError('No se detectó cámara. Continuando con voz y texto.');
          return audioOnly;
        } catch {
          setError('Sin acceso a micrófono/cámara. Continuando en modo texto.');
          return null;
        }
      }
      setError('Sin acceso a micrófono. Continuando en modo texto.');
      return null;
    }
  };

  const bindDataChannel = (dc: RTCDataChannel) => {
    dcRef.current = dc;
    dc.onopen = () => {
      setStep('connected');
      setConnState('conectado');
      setError(null);
    };
    dc.onmessage = (event) => {
      const text = String(event.data || '').trim().slice(0, 4000);
      if (!text) return;
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sender: 'peer',
          text,
          createdAt: new Date().toISOString(),
        },
      ]);
    };
    dc.onclose = () => {
      setConnState('cerrado');
    };
  };

  const createPeerConnection = () => {
    // Zero external STUN/TURN servers: strictly direct local/host/hotspot P2P
    const pc = new RTCPeerConnection({ iceServers: [] });
    const remoteStream = new MediaStream();
    remoteStreamRef.current = remoteStream;

    pc.ontrack = (evt) => {
      if (evt.streams && evt.streams[0]) {
        for (const t of evt.streams[0].getTracks()) {
          if (!remoteStream.getTracks().some((e) => e.id === t.id)) {
            remoteStream.addTrack(t);
          }
        }
      } else if (!remoteStream.getTracks().some((e) => e.id === evt.track.id)) {
        remoteStream.addTrack(evt.track);
      }
      setHasRemoteStream(true);
    };

    pc.onconnectionstatechange = () => {
      setConnState(pc.connectionState);
      if (pc.connectionState === 'connected') {
        setStep('connected');
      }
    };

    pcRef.current = pc;
    return pc;
  };

  const handleStartHost = async () => {
    setBusy(true);
    setError(null);
    cleanupConnection();
    setRole('host');
    setLocalCode('');
    setRemoteCodeInput('');
    setMessages([]);

    try {
      const pc = createPeerConnection();
      const dc = pc.createDataChannel('enlace-p2p', { ordered: true });
      bindDataChannel(dc);

      const stream = await acquireMedia(mode);
      if (stream) {
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }
      }

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceComplete(pc);

      if (!pc.localDescription?.sdp) {
        throw new Error('No se pudo generar el código de invitación.');
      }

      setLocalCode(
        encodeSignal({
          t: 'o',
          m: mode,
          s: pc.localDescription.sdp,
        })
      );
      setStep('handshake');
      setConnState('esperando respuesta');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error creando enlace P2P.');
      cleanupConnection();
      setRole('idle');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyHostAnswer = async (e: FormEvent) => {
    e.preventDefault();
    const pc = pcRef.current;
    if (!pc) return;
    const decoded = decodeSignal(remoteCodeInput);
    if (!decoded || decoded.t !== 'a') {
      setError('El código de respuesta no es válido. Verifica que copiaste el texto completo.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await pc.setRemoteDescription({ type: 'answer', sdp: decoded.s });
      setConnState('conectando');
    } catch {
      setError('No se pudo aplicar la respuesta. Genera un nuevo código e inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptOfferAsGuest = async (e: FormEvent) => {
    e.preventDefault();
    const decoded = decodeSignal(remoteCodeInput);
    if (!decoded || decoded.t !== 'o') {
      setError('El código de invitación no es válido. Asegúrate de copiarlo completo.');
      return;
    }

    setBusy(true);
    setError(null);
    cleanupConnection();
    setRole('guest');
    setMode(decoded.m);
    setLocalCode('');
    setMessages([]);

    try {
      const pc = createPeerConnection();
      pc.ondatachannel = (evt) => {
        bindDataChannel(evt.channel);
      };

      const stream = await acquireMedia(decoded.m);
      if (stream) {
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }
      }

      await pc.setRemoteDescription({ type: 'offer', sdp: decoded.s });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceComplete(pc);

      if (!pc.localDescription?.sdp) {
        throw new Error('No se pudo generar el código de respuesta.');
      }

      setLocalCode(
        encodeSignal({
          t: 'a',
          m: decoded.m,
          s: pc.localDescription.sdp,
        })
      );
      setStep('handshake');
      setConnState('esperando confirmación');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error procesando invitación.');
      cleanupConnection();
      setRole('idle');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async () => {
    if (!localCode) return;
    try {
      await navigator.clipboard.writeText(localCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleSendChat = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open') {
      setError('El canal directo aún no está abierto.');
      return;
    }
    dc.send(text);
    setMessages((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        sender: 'self',
        text,
        createdAt: new Date().toISOString(),
      },
    ]);
    setDraft('');
  };

  const toggleMic = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !micEnabled;
    for (const t of stream.getAudioTracks()) t.enabled = next;
    setMicEnabled(next);
  };

  const toggleCamera = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !cameraEnabled;
    for (const t of stream.getVideoTracks()) t.enabled = next;
    setCameraEnabled(next);
  };

  const resetAll = () => {
    cleanupConnection();
    setRole('idle');
    setStep('setup');
    setLocalCode('');
    setRemoteCodeInput('');
    setError(null);
    setMessages([]);
  };

  return (
    <div className={`${standalone ? 'min-h-screen' : 'h-full'} flex flex-col bg-[#F8FAFC] text-[#0F172A]`}>
      <div className="px-6 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Volver
            </button>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 truncate flex items-center gap-2">
              <WifiOff className="h-4 w-4 text-[#1D4ED8] shrink-0" />
              Directo P2P (sin internet ni servidor)
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              Enlace cifrado dispositivo a dispositivo por hotspot sin datos, Wi‑Fi Direct o cable ·
              Estado: {connState}
            </p>
          </div>
        </div>

        {(step === 'handshake' || step === 'connected') && (
          <button
            type="button"
            onClick={resetAll}
            className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <PhoneOff className="h-3.5 w-3.5" />
            Cerrar enlace
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-5xl mx-auto space-y-6">
          {error && (
            <div
              role="alert"
              className="p-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg"
            >
              {error}
            </div>
          )}

          {step === 'setup' && (
            <>
              <div className="bg-white border border-slate-200 rounded-xl p-5 text-xs text-slate-600 leading-relaxed space-y-1.5">
                <p className="font-semibold text-slate-900 text-sm">
                  Cómo funciona sin internet y sin red local fija
                </p>
                <p>
                  No usa servidores ni internet. Solo necesita que ambos equipos tengan un enlace
                  físico directo entre sí (por ejemplo: <strong>punto de acceso / hotspot del teléfono sin datos móviles</strong>, Wi‑Fi Direct, cable USB o dos pestañas del mismo equipo). Intercambien los códigos mediante Bluetooth, Nearby Share, AirDrop o QR/copiar-pegar.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      1. Crear enlace (Anfitrión)
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Genera un código de conexión WebRTC directo sin servidor.
                    </p>
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'text', label: 'Solo texto' },
                        { id: 'audio', label: 'Voz + texto' },
                        { id: 'video', label: 'Video + voz' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMode(opt.id)}
                        className={`flex-1 py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          mode === opt.id
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleStartHost()}
                    disabled={busy}
                    className="w-full h-10 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    <Link2 className="h-4 w-4" />
                    {busy && role === 'host' ? 'Generando código...' : 'Generar código de enlace'}
                  </button>
                </div>

                <form
                  onSubmit={(e) => void handleAcceptOfferAsGuest(e)}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      2. Unirse con código (Invitado)
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Pega el código del anfitrión para generar tu código de respuesta.
                    </p>
                  </div>

                  <textarea
                    rows={4}
                    required
                    value={remoteCodeInput}
                    onChange={(e) => setRemoteCodeInput(e.target.value)}
                    placeholder="Pega aquí el código de enlace recibido..."
                    className="w-full p-3 font-mono text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8] resize-none"
                  />

                  <button
                    type="submit"
                    disabled={busy || !remoteCodeInput.trim()}
                    className="w-full h-10 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {busy && role === 'guest'
                      ? 'Procesando código...'
                      : 'Aceptar y generar respuesta'}
                  </button>
                </form>
              </div>
            </>
          )}

          {step === 'handshake' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {role === 'host'
                      ? 'Paso 1: Envía este código al otro equipo'
                      : 'Paso 2: Envía esta respuesta al anfitrión'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="h-8 px-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={6}
                  value={localCode}
                  className="w-full p-3 font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg resize-none"
                />
                <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {localCode.length} caracteres · Pásalo por Bluetooth, Nearby Share, AirDrop o cable.
                </p>
              </div>

              {role === 'host' ? (
                <form
                  onSubmit={(e) => void handleApplyHostAnswer(e)}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Paso 2: Pega el código de respuesta
                  </h3>
                  <textarea
                    rows={6}
                    required
                    value={remoteCodeInput}
                    onChange={(e) => setRemoteCodeInput(e.target.value)}
                    placeholder="Pega aquí la respuesta generada por el otro equipo..."
                    className="w-full p-3 font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8] resize-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || !remoteCodeInput.trim()}
                    className="w-full h-10 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {busy ? 'Conectando...' : 'Conectar ahora'}
                  </button>
                </form>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-center space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Esperando al anfitrión...
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    En cuanto el anfitrión pegue tu código de respuesta y pulse{' '}
                    <strong>Conectar ahora</strong>, esta pantalla abrirá automáticamente el chat,
                    voz o videollamada directa sin servidor.
                  </p>
                </div>
              )}
            </div>
          )}

          {step === 'connected' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {mode !== 'text' && (
                <div className="lg:col-span-7 bg-[#0F172A] rounded-xl p-4 flex flex-col gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
                    <div className="relative bg-slate-900 border border-slate-700 rounded-lg overflow-hidden aspect-video flex items-center justify-center">
                      <video
                        ref={localVideoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full h-full object-cover scale-x-[-1]"
                      />
                      {!hasLocalStream && (
                        <span className="absolute text-xs text-slate-400">Sin cámara local</span>
                      )}
                      <span className="absolute bottom-2 left-2.5 text-[11px] font-medium text-white bg-black/60 px-2 py-0.5 rounded">
                        Tú
                      </span>
                    </div>

                    <div className="relative bg-slate-900 border border-slate-700 rounded-lg overflow-hidden aspect-video flex items-center justify-center">
                      <video
                        ref={remoteVideoRef}
                        autoPlay
                        playsInline
                        className="w-full h-full object-cover"
                      />
                      {!hasRemoteStream && (
                        <span className="absolute text-xs text-slate-400">Esperando audio/video</span>
                      )}
                      <span className="absolute bottom-2 left-2.5 text-[11px] font-medium text-white bg-black/60 px-2 py-0.5 rounded">
                        Contacto P2P
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={toggleMic}
                      className={`h-10 px-4 rounded-lg text-xs font-semibold flex items-center gap-2 ${
                        micEnabled
                          ? 'bg-slate-800 hover:bg-slate-700 text-white'
                          : 'bg-rose-600 text-white'
                      }`}
                    >
                      {micEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                      {micEnabled ? 'Micrófono' : 'Silenciado'}
                    </button>
                    {mode === 'video' && (
                      <button
                        type="button"
                        onClick={toggleCamera}
                        className={`h-10 px-4 rounded-lg text-xs font-semibold flex items-center gap-2 ${
                          cameraEnabled
                            ? 'bg-slate-800 hover:bg-slate-700 text-white'
                            : 'bg-slate-700 text-slate-300'
                        }`}
                      >
                        {cameraEnabled ? (
                          <Video className="h-4 w-4" />
                        ) : (
                          <VideoOff className="h-4 w-4" />
                        )}
                        {cameraEnabled ? 'Cámara' : 'Apagada'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div
                className={`${
                  mode === 'text' ? 'lg:col-span-12' : 'lg:col-span-5'
                } bg-white border border-slate-200 rounded-xl flex flex-col min-h-[380px]`}
              >
                <div className="px-4 py-3 border-b border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Chat directo cifrado (RTCDataChannel)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Los mensajes viajan directo entre ambos dispositivos sin pasar por servidor.
                  </p>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-2.5 max-h-[340px]">
                  {messages.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-10">
                      Canal abierto. Escribe el primer mensaje directo.
                    </p>
                  ) : (
                    messages.map((m) => (
                      <div
                        key={m.id}
                        className={`flex ${m.sender === 'self' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[80%] px-3 py-2 rounded-xl text-sm ${
                            m.sender === 'self'
                              ? 'bg-[#0F172A] text-white'
                              : 'bg-slate-100 text-slate-900 border border-slate-200'
                          }`}
                        >
                          {m.text}
                        </div>
                      </div>
                    ))
                  )}
                  <div ref={chatBottomRef} />
                </div>

                <form
                  onSubmit={handleSendChat}
                  className="p-3 border-t border-slate-200 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Mensaje P2P..."
                    maxLength={4000}
                    className="flex-1 h-10 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                  />
                  <button
                    type="submit"
                    disabled={!draft.trim()}
                    className="h-10 px-3.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <Send className="h-4 w-4" />
                    Enviar
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
