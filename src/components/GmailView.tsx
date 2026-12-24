import {
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Video,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, fetchGmailMessageDetail, fetchGmailMessages } from '../lib/api';
import type {
  GmailMessageDetail,
  GmailMessageSummary,
  PendingGmailConfirmation,
  Room,
} from '../types';

interface GmailViewProps {
  token: string;
  activeRoom: Room | null;
  onAuthExpired: () => void;
  onRequestSendEmail: (payload: PendingGmailConfirmation) => void;
  onOpenDmWithContact: (email: string, name: string) => void;
  onStartVideoInvite: (email: string, name: string) => void;
  sentRefreshKey: number;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
}

export function GmailView({
  token,
  activeRoom,
  onAuthExpired,
  onRequestSendEmail,
  onOpenDmWithContact,
  onStartVideoInvite,
  sentRefreshKey,
}: GmailViewProps) {
  const [label, setLabel] = useState<'INBOX' | 'SENT'>('INBOX');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<GmailMessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [replyThreadId, setReplyThreadId] = useState<string | undefined>(undefined);

  const loadMessages = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchGmailMessages(token, label, activeQuery);
      setMessages(res.messages);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los correos.');
    } finally {
      setLoading(false);
    }
  }, [token, label, activeQuery, onAuthExpired]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages, sentRefreshKey]);

  const handleSelectMessage = async (msg: GmailMessageSummary) => {
    setSelectedId(msg.id);
    setDetailLoading(true);
    try {
      const full = await fetchGmailMessageDetail(token, msg.id);
      setDetail(full);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'No se pudo leer el correo.');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  const openCompose = (to = '', subject = '', body = '', threadId?: string) => {
    setComposeTo(to);
    setComposeSubject(subject);
    setComposeBody(body);
    setReplyThreadId(threadId);
    setComposeOpen(true);
  };

  const handleComposeSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!composeTo.trim() || !composeSubject.trim() || !composeBody.trim()) return;
    onRequestSendEmail({
      to: composeTo.trim(),
      subject: composeSubject.trim(),
      body: composeBody.trim(),
      replyToThreadId: replyThreadId,
      contextLabel: replyThreadId
        ? 'Responderás a este hilo desde tu cuenta real de Gmail.'
        : 'Este mensaje se enviará desde tu cuenta real de Gmail.',
    });
    setComposeOpen(false);
  };

  const handleInviteFromDetail = () => {
    if (!detail) return;
    onStartVideoInvite(detail.fromEmail, detail.fromName);
  };

  return (
    <div className="h-full flex flex-col bg-white">
      <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-4">
          <h2 className="text-base font-semibold text-slate-900">Gmail</h2>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setLabel('INBOX');
                setSelectedId(null);
                setDetail(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                label === 'INBOX'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Recibidos
            </button>
            <button
              type="button"
              onClick={() => {
                setLabel('SENT');
                setSelectedId(null);
                setDetail(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                label === 'SENT'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Enviados
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <form onSubmit={handleSearch} className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Buscar en Gmail..."
              className="h-9 pl-8 pr-3 w-52 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
            />
          </form>
          <button
            type="button"
            onClick={() => void loadMessages()}
            aria-label="Actualizar correos"
            className="h-9 w-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => openCompose('', '', '')}
            className="h-9 px-3.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Redactar
          </button>
        </div>
      </div>

      {error && (
        <div className="mx-6 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadMessages()}
            className="font-semibold underline whitespace-nowrap"
          >
            Reintentar
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-5 border-r border-slate-200 overflow-y-auto">
          {loading ? (
            <div className="divide-y divide-slate-100">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="p-4 space-y-2 animate-pulse">
                  <div className="flex justify-between">
                    <div className="h-3.5 w-32 bg-slate-200 rounded" />
                    <div className="h-3 w-12 bg-slate-100 rounded" />
                  </div>
                  <div className="h-3.5 w-4/5 bg-slate-200 rounded" />
                  <div className="h-3 w-full bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : messages.length === 0 ? (
            <div className="p-10 text-center">
              <Mail className="h-7 w-7 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-800">No hay correos para mostrar</p>
              <p className="text-xs text-slate-500 mt-1">
                {activeQuery
                  ? 'Prueba con otra búsqueda.'
                  : 'Tu bandeja está vacía en esta categoría.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {messages.map((msg) => {
                const isSelected = msg.id === selectedId;
                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => void handleSelectMessage(msg)}
                    className={`w-full text-left px-5 py-3.5 transition-colors hover:bg-slate-50 ${
                      isSelected ? 'bg-slate-100/90' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span
                        className={`text-xs truncate ${
                          msg.unread ? 'font-bold text-slate-900' : 'font-medium text-slate-700'
                        }`}
                      >
                        {label === 'SENT' ? `Para: ${msg.to}` : msg.fromName}
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono tabular-nums shrink-0">
                        {formatDate(msg.date)}
                      </span>
                    </div>
                    <p
                      className={`text-sm truncate mt-0.5 ${
                        msg.unread ? 'font-semibold text-slate-900' : 'text-slate-800'
                      }`}
                    >
                      {msg.subject}
                    </p>
                    <p className="text-xs text-slate-500 truncate mt-0.5">{msg.snippet}</p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 overflow-y-auto bg-slate-50/40">
          {detailLoading ? (
            <div className="p-8 space-y-4 animate-pulse">
              <div className="h-5 w-2/3 bg-slate-200 rounded" />
              <div className="h-3.5 w-1/3 bg-slate-200 rounded" />
              <div className="h-32 w-full bg-slate-100 rounded-lg mt-6" />
            </div>
          ) : !detail ? (
            <div className="h-full flex flex-col items-center justify-center p-10 text-center">
              <p className="text-sm font-medium text-slate-800">Selecciona un correo</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Podrás leerlo en texto plano seguro, responder con confirmación o invitar al
                remitente a una videollamada en tu servidor.
              </p>
            </div>
          ) : (
            <div className="p-6 lg:p-8 space-y-5">
              <div className="flex items-start justify-between gap-4 flex-wrap pb-4 border-b border-slate-200">
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold text-slate-900">{detail.subject}</h3>
                  <p className="text-xs text-slate-600 mt-1">
                    {detail.fromName} ({detail.fromEmail}) ·{' '}
                    <span className="font-mono tabular-nums">
                      {new Date(detail.date).toLocaleString('es-MX')}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenDmWithContact(detail.fromEmail, detail.fromName)
                    }
                    className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Mensaje
                  </button>
                  <button
                    type="button"
                    onClick={handleInviteFromDetail}
                    className="h-9 px-3 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Video className="h-3.5 w-3.5" />
                    Invitar a videollamada
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openCompose(
                        detail.fromEmail,
                        detail.subject.startsWith('Re:')
                          ? detail.subject
                          : `Re: ${detail.subject}`,
                        `\n\n--- En respuesta a ${detail.fromName} ---\n`,
                        detail.threadId
                      )
                    }
                    className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Reply className="h-3.5 w-3.5" />
                    Responder
                  </button>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <pre className="whitespace-pre-wrap break-words font-sans text-sm text-slate-800 leading-relaxed">
                  {detail.bodyText || '(Sin contenido de texto)'}
                </pre>
              </div>
              {activeRoom && (
                <p className="text-xs text-slate-500">
                  Sala activa para invitaciones: <span className="font-medium text-slate-700">{activeRoom.name}</span>
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {composeOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Redactar correo"
        >
          <form
            onSubmit={handleComposeSubmit}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {replyThreadId ? 'Responder por Gmail' : 'Nuevo correo de Gmail'}
              </h3>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                aria-label="Cerrar"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Para</label>
                <input
                  type="email"
                  required
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="contacto@correo.com"
                  className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Asunto</label>
                <input
                  type="text"
                  required
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Asunto del mensaje"
                  className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Mensaje</label>
                <textarea
                  required
                  rows={6}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  placeholder="Escribe tu correo..."
                  className="w-full p-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] resize-none"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF]"
              >
                Revisar y enviar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
