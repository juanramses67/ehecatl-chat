import {
  Check,
  Copy,
  Hash,
  Mail,
  Phone,
  Send,
  User,
  Video,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { AppUser, CallMode, ChatMessage, Room } from '../types';
import { Avatar } from './Avatar';

interface ChatViewProps {
  room: Room | null;
  messages: ChatMessage[];
  currentUser: AppUser;
  typingUsers: string[];
  onSendMessage: (roomId: string, text: string) => void;
  onTyping: (roomId: string, isTyping: boolean) => void;
  onStartCall: (room: Room, mode: CallMode) => void;
  onInviteViaGmail: (room: Room) => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}

export function ChatView({
  room,
  messages,
  currentUser,
  typingUsers,
  onSendMessage,
  onTyping,
  onStartCall,
  onInviteViaGmail,
}: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, room?.id]);

  if (!room) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-center">
        <div className="max-w-sm">
          <h2 className="text-base font-semibold text-slate-900">Selecciona una sala</h2>
          <p className="text-sm text-slate-500 mt-1.5">
            Elige un canal o conversación directa en la barra lateral para comenzar a chatear o
            iniciar una llamada.
          </p>
        </div>
      </div>
    );
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onSendMessage(room.id, text);
    setDraft('');
    onTyping(room.id, false);
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    onTyping(room.id, val.trim().length > 0);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      onTyping(room.id, false);
    }, 1800);
  };

  const handleCopyLink = async () => {
    const link = `${window.location.origin}/?room=${encodeURIComponent(room.id)}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="h-full flex flex-col bg-white">
      <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 flex-wrap">
        <div className="min-w-0 flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 shrink-0">
            {room.type === 'dm' ? <User className="h-4 w-4" /> : <Hash className="h-4 w-4" />}
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 truncate">{room.name}</h2>
            <p className="text-xs text-slate-500 truncate">{room.description}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={handleCopyLink}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedLink ? 'Copiado' : 'Enlace'}
          </button>
          <button
            type="button"
            onClick={() => onInviteViaGmail(room)}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Mail className="h-3.5 w-3.5" />
            Invitar
          </button>
          <button
            type="button"
            onClick={() => onStartCall(room, 'audio')}
            className="h-9 px-3 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Phone className="h-3.5 w-3.5" />
            Llamar
          </button>
          <button
            type="button"
            onClick={() => onStartCall(room, 'video')}
            className="h-9 px-3.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Video className="h-3.5 w-3.5" />
            Videollamada
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-16">
            <p className="text-sm font-medium text-slate-800">Sin mensajes en esta sala todavía</p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              Los mensajes que envíes se sincronizan en vivo mediante nuestro servidor WebSocket y
              se guardan en el servidor.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.kind === 'call-event') {
              return (
                <div
                  key={msg.id}
                  className="py-2 flex items-center justify-center gap-2 text-xs text-slate-500"
                >
                  <Video className="h-3.5 w-3.5 text-[#1D4ED8]" />
                  <span>{msg.text}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatTime(msg.createdAt)}</span>
                </div>
              );
            }

            const isOwn = msg.senderEmail === currentUser.email;
            return (
              <div
                key={msg.id}
                className={`flex items-start gap-3 ${isOwn ? 'flex-row-reverse' : ''}`}
              >
                <Avatar name={msg.senderName} src={msg.senderPhoto} size="sm" />
                <div className={`max-w-[72%] ${isOwn ? 'items-end text-right' : 'items-start'} flex flex-col`}>
                  <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
                    <span className="font-medium text-slate-700">{isOwn ? 'Tú' : msg.senderName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatTime(msg.createdAt)}</span>
                    {msg.pending && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 font-medium">Pendiente</span>
                      </>
                    )}
                  </div>
                  <div
                    className={`px-3.5 py-2.5 rounded-xl text-sm leading-relaxed whitespace-pre-wrap break-words text-left ${
                      isOwn
                        ? msg.pending
                          ? 'bg-slate-700 text-slate-100'
                          : 'bg-[#0F172A] text-white'
                        : 'bg-slate-100 text-slate-900 border border-slate-200/70'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <div className="px-6 pb-4 pt-2 border-t border-slate-200 bg-white">
        {typingUsers.length > 0 && (
          <p className="text-xs text-slate-500 mb-2">
            {typingUsers.join(', ')} {typingUsers.length === 1 ? 'está escribiendo...' : 'están escribiendo...'}
          </p>
        )}
        <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
          <input
            type="text"
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            placeholder={`Escribe un mensaje en ${room.name}...`}
            maxLength={4000}
            className="flex-1 h-11 px-4 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-colors"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            className="h-11 px-4 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
          >
            <Send className="h-4 w-4" />
            Enviar
          </button>
        </form>
      </div>
    </div>
  );
}
