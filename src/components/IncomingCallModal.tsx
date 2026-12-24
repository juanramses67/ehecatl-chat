import { Phone, PhoneOff, Video, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { IncomingCallPayload } from '../types';
import { Avatar } from './Avatar';

interface IncomingCallModalProps {
  call: IncomingCallPayload | null;
  onAccept: (call: IncomingCallPayload) => void;
  onReject: (call: IncomingCallPayload) => void;
}

export function IncomingCallModal({ call, onAccept, onReject }: IncomingCallModalProps) {
  const [mutedRing, setMutedRing] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!call || mutedRing) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    const playChime = () => {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = audioCtxRef.current || new AudioCtx();
        audioCtxRef.current = ctx;
        const now = ctx.currentTime;

        [523.25, 659.25].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.14);
          gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
          gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.35);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + idx * 0.14);
          osc.stop(now + idx * 0.14 + 0.38);
        });
      } catch {
        // Autoplay policy may block Web Audio before user gesture
      }
    };

    playChime();
    timer = setInterval(playChime, 2600);
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [call, mutedRing]);

  if (!call) return null;

  return (
    <div
      className="fixed top-5 right-5 z-50 w-[340px] max-w-[calc(100vw-2rem)] bg-[#0F172A] text-white border border-slate-700 rounded-xl shadow-2xl p-4"
      role="alertdialog"
      aria-label="Llamada entrante"
    >
      <div className="flex items-start gap-3">
        <Avatar name={call.fromName} src={call.fromPhoto} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-slate-400">
            {call.mode === 'video' ? 'Videollamada entrante' : 'Llamada de voz entrante'} · {call.roomName}
          </p>
          <p className="text-base font-semibold text-white truncate mt-0.5">{call.fromName}</p>
          <p className="text-xs text-slate-400 truncate">{call.fromEmail}</p>
        </div>
        <button
          type="button"
          onClick={() => setMutedRing((v) => !v)}
          aria-label={mutedRing ? 'Activar tono' : 'Silenciar tono'}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
        >
          {mutedRing ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
      </div>

      <div className="mt-4 flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => onReject(call)}
          className="flex-1 h-10 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
        >
          <PhoneOff className="h-4 w-4" />
          Rechazar
        </button>
        <button
          type="button"
          onClick={() => onAccept(call)}
          className="flex-1 h-10 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
        >
          {call.mode === 'video' ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
          Contestar
        </button>
      </div>
    </div>
  );
}
