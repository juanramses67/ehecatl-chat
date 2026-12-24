import {
  Hash,
  Link2,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Phone,
  Plus,
  Server,
  User as UserIcon,
  Video,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar } from './components/Avatar';
import { CallStage } from './components/CallStage';
import { CallsHistoryView, NetworkArchitectureView } from './components/CallsAndNetworkView';
import { ChatView } from './components/ChatView';
import { ConfirmGmailModal } from './components/ConfirmGmailModal';
import { DirectP2PView } from './components/DirectP2PView';
import { GmailView } from './components/GmailView';
import { IncomingCallModal } from './components/IncomingCallModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SignedOutLanding } from './components/SignedOutLanding';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { ApiError, createLocalSession, sendGmailMessage } from './lib/api';
import { googleSignIn, initAuth, logout } from './lib/firebase';
import {
  cacheRoomsAndMessages,
  clearOfflineQueueItem,
  enqueueOfflineMessage,
  loadCachedMessages,
  loadCachedRooms,
  loadOfflineQueue,
} from './lib/offlineQueue';
import { type RemotePeerView, WebRTCManager } from './lib/webrtc';
import { type ConnectionStatus, SignalingClient } from './lib/wsClient';
import type {
  AppUser,
  AppView,
  CallLog,
  CallMode,
  ChatMessage,
  IceServerConfig,
  IncomingCallPayload,
  OnlineUser,
  PendingGmailConfirmation,
  Room,
  RtcPeerStats,
} from './types';

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  }
  return `m_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export default function App() {
  // Auth state
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isLocalLoggingIn, setIsLocalLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const isOnline = useOnlineStatus();
  const [pendingQueueCount, setPendingQueueCount] = useState<number>(() => loadOfflineQueue().length);

  // Navigation & layout
  const [activeView, setActiveView] = useState<AppView>('chat');
  const [standaloneP2P, setStandaloneP2P] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);

  // Real-time server state
  const [wsStatus, setWsStatus] = useState<ConnectionStatus>('disconnected');
  const [selfConnId, setSelfConnId] = useState<string | null>(null);
  const [rooms, setRooms] = useState<Room[]>(() => loadCachedRooms());
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, ChatMessage[]>>(() =>
    loadCachedMessages()
  );
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);
  const [callLogs, setCallLogs] = useState<CallLog[]>([]);
  const [typingByRoom, setTypingByRoom] = useState<Record<string, Record<string, string>>>({});
  const [iceServers, setIceServers] = useState<IceServerConfig[]>([
    { urls: 'stun:stun.l.google.com:19302' },
  ]);
  const [turnConfigured, setTurnConfigured] = useState(false);

  // Call & WebRTC state
  const [activeCall, setActiveCall] = useState<{
    roomId: string;
    roomName: string;
    mode: CallMode;
  } | null>(null);
  const [callViewFocused, setCallViewFocused] = useState(true);
  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerView[]>([]);
  const [micEnabled, setMicEnabled] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [rtcStats, setRtcStats] = useState<RtcPeerStats[]>([]);
  const [callNotice, setCallNotice] = useState<string | null>(null);

  // Modals
  const [createRoomOpen, setCreateRoomOpen] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [newDmEmail, setNewDmEmail] = useState('');
  const [inviteModalRoom, setInviteModalRoom] = useState<Room | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [pendingGmail, setPendingGmail] = useState<PendingGmailConfirmation | null>(null);
  const [sendingGmail, setSendingGmail] = useState(false);
  const [gmailRefreshKey, setGmailRefreshKey] = useState(0);

  const signalingRef = useRef<SignalingClient | null>(null);
  const rtcRef = useRef<WebRTCManager | null>(null);
  const urlHandledRef = useRef(false);
  const activeRoomIdRef = useRef<string | null>(null);
  const selfConnIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeRoomIdRef.current = activeRoomId;
  }, [activeRoomId]);

  useEffect(() => {
    selfConnIdRef.current = selfConnId;
  }, [selfConnId]);

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4200);
  }, []);

  const handleAuthExpired = useCallback(() => {
    rtcRef.current?.destroy();
    rtcRef.current = null;
    signalingRef.current?.disconnect();
    signalingRef.current = null;
    setToken(null);
    setCurrentUser(null);
    setActiveCall(null);
    setIncomingCall(null);
    setNeedsAuth(true);
    setAuthNotice('Tu sesión de Google expiró. Vuelve a iniciar sesión para reconectar Gmail y el servidor.');
  }, []);

  // Initialize Firebase auth listener
  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setCurrentUser({
          uid: signedInUser.uid,
          email: (signedInUser.email || '').toLowerCase(),
          displayName: signedInUser.displayName || signedInUser.email?.split('@')[0] || 'Usuario',
          photoURL: signedInUser.photoURL || null,
        });
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setCurrentUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  // Connect WebSocket signaling & WebRTC manager when authenticated
  useEffect(() => {
    if (!token) return;

    const signaling = new SignalingClient();
    signalingRef.current = signaling;

    const rtc = new WebRTCManager(signaling, iceServers, {
      onLocalStream: (stream) => setLocalStream(stream),
      onPeersChange: (peers) => setRemotePeers(peers),
      onStatsUpdate: (stats) => setRtcStats(stats),
      onNotice: (msg) => setCallNotice(msg),
      onScreenShareStopped: () => setScreenSharing(false),
    });
    rtcRef.current = rtc;

    const unsubStatus = signaling.onStatus((status) => setWsStatus(status));

    const unsubs = [
      signaling.on('auth:error', (payload: { message?: string }) => {
        showToast(payload.message || 'Sesión no válida.', 'error');
        handleAuthExpired();
      }),
      signaling.on('auth:ok', (payload: {
        connId: string;
        user: AppUser;
        rooms: Room[];
        onlineUsers: OnlineUser[];
        callLogs: CallLog[];
        messages: ChatMessage[];
        activeRoomId: string | null;
        iceConfig?: { iceServers: IceServerConfig[]; turnConfigured: boolean };
      }) => {
        setSelfConnId(payload.connId);
        setCurrentUser(payload.user);
        setRooms(payload.rooms);
        setOnlineUsers(payload.onlineUsers);
        setCallLogs(payload.callLogs);

        if (payload.iceConfig) {
          setIceServers(payload.iceConfig.iceServers);
          setTurnConfigured(payload.iceConfig.turnConfigured);
          rtc.updateIceServers(payload.iceConfig.iceServers);
        }

        if (payload.activeRoomId) {
          setActiveRoomId((prev) => prev || payload.activeRoomId);
          setMessagesByRoom((prev) => ({
            ...prev,
            [payload.activeRoomId!]: payload.messages || [],
          }));
        }

        // Flush any chat messages queued while offline
        const queued = loadOfflineQueue();
        if (queued.length > 0) {
          for (const item of queued) {
            signaling.send('chat:send', {
              roomId: item.roomId,
              text: item.text,
              clientId: item.clientId,
            });
          }
          showToast(`Sincronizando ${queued.length} mensaje(s) pendiente(s)...`);
        }

        // Check URL params for direct room / call link (?room=...&joinCall=video|audio)
        if (!urlHandledRef.current) {
          urlHandledRef.current = true;
          const params = new URLSearchParams(window.location.search);
          const urlRoom = params.get('room');
          const urlJoinCall = params.get('joinCall');
          if (urlRoom) {
            signaling.send('room:join', { roomId: urlRoom });
            setActiveRoomId(urlRoom);
            setActiveView('chat');
            if (urlJoinCall === 'video' || urlJoinCall === 'audio') {
              const targetMode: CallMode = urlJoinCall;
              setTimeout(() => {
                setActiveCall({
                  roomId: urlRoom,
                  roomName: urlRoom.replace(/-/g, ' '),
                  mode: targetMode,
                });
                setCallViewFocused(true);
                setCameraEnabled(targetMode === 'video');
                setMicEnabled(true);
                void rtc.joinCall(urlRoom, targetMode, payload.connId);
              }, 250);
            }
          }
        }
      }),
      signaling.on('presence:update', (payload: { onlineUsers: OnlineUser[] }) => {
        setOnlineUsers(payload.onlineUsers);
      }),
      signaling.on('room:created', (payload: { room: Room }) => {
        setRooms((prev) => {
          if (prev.some((r) => r.id === payload.room.id)) return prev;
          return [payload.room, ...prev];
        });
      }),
      signaling.on('room:history', (payload: { roomId: string; messages: ChatMessage[] }) => {
        setMessagesByRoom((prev) => ({ ...prev, [payload.roomId]: payload.messages || [] }));
      }),
      signaling.on('room:dm-opened', (payload: { room: Room; messages: ChatMessage[] }) => {
        setRooms((prev) => {
          if (prev.some((r) => r.id === payload.room.id)) return prev;
          return [payload.room, ...prev];
        });
        setMessagesByRoom((prev) => ({ ...prev, [payload.room.id]: payload.messages || [] }));
        setActiveRoomId(payload.room.id);
        setActiveView('chat');
        setCallViewFocused(false);
        setMobileMenuOpen(false);
      }),
      signaling.on('chat:message', (payload: { message: ChatMessage }) => {
        const msg = payload.message;
        const remaining = clearOfflineQueueItem(msg.id);
        setPendingQueueCount(remaining.length);
        setMessagesByRoom((prev) => {
          const list = prev[msg.roomId] || [];
          const existingIdx = list.findIndex((existing) => existing.id === msg.id);
          if (existingIdx !== -1) {
            const copy = [...list];
            copy[existingIdx] = { ...msg, pending: false };
            return { ...prev, [msg.roomId]: copy };
          }
          return { ...prev, [msg.roomId]: [...list, msg] };
        });
        setRooms((prev) =>
          prev.map((r) => (r.id === msg.roomId ? { ...r, lastMessageAt: msg.createdAt } : r))
        );
      }),
      signaling.on('chat:typing', (payload: { roomId: string; email: string; displayName: string; isTyping: boolean }) => {
        setTypingByRoom((prev) => {
          const roomMap = { ...(prev[payload.roomId] || {}) };
          if (payload.isTyping) {
            roomMap[payload.email] = payload.displayName;
          } else {
            delete roomMap[payload.email];
          }
          return { ...prev, [payload.roomId]: roomMap };
        });
      }),
      signaling.on('call:incoming', (payload: IncomingCallPayload) => {
        setIncomingCall(payload);
      }),
      signaling.on('call:log-updated', (payload: { log: CallLog }) => {
        setCallLogs((prev) => {
          const idx = prev.findIndex((c) => c.id === payload.log.id);
          if (idx === -1) return [payload.log, ...prev];
          const copy = [...prev];
          copy[idx] = payload.log;
          return copy;
        });
      }),
      signaling.on('call:rejected', (payload: { byName: string }) => {
        showToast(`${payload.byName} rechazó la llamada.`);
      }),
      signaling.on('error', (payload: { message?: string }) => {
        if (payload.message) showToast(payload.message, 'error');
      }),
    ];

    signaling.connect(token);

    return () => {
      unsubStatus();
      for (const unsub of unsubs) unsub();
      rtc.destroy();
      signaling.disconnect();
      rtcRef.current = null;
      signalingRef.current = null;
    };
  }, [token, handleAuthExpired, showToast]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setCurrentUser({
        uid: result.user.uid,
        email: (result.user.email || '').toLowerCase(),
        displayName: result.user.displayName || result.user.email?.split('@')[0] || 'Usuario',
        photoURL: result.user.photoURL || null,
      });
      setToken(result.accessToken);
      setNeedsAuth(false);
    } catch {
      setAuthNotice(
        'No se pudo completar el inicio de sesión con Google. Permite ventanas emergentes e inténtalo de nuevo.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLocalSignIn = async (displayName: string) => {
    setIsLocalLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await createLocalSession(displayName);
      setCurrentUser(result.user);
      setToken(result.token);
      setNeedsAuth(false);
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'No se pudo conectar al servidor local. Verifica que esté encendido en esta red.'
      );
    } finally {
      setIsLocalLoggingIn(false);
    }
  };

  // Persist recent rooms and confirmed messages for offline viewing
  useEffect(() => {
    if (rooms.length > 0) {
      cacheRoomsAndMessages(rooms, messagesByRoom);
    }
  }, [rooms, messagesByRoom]);

  const handleSignOut = async () => {
    const wasLocal = currentUser?.isLocal;
    rtcRef.current?.destroy();
    rtcRef.current = null;
    signalingRef.current?.disconnect();
    signalingRef.current = null;
    setActiveCall(null);
    setIncomingCall(null);
    setToken(null);
    setCurrentUser(null);
    setNeedsAuth(true);
    if (!wasLocal) {
      await logout();
    }
  };

  const selectRoom = (room: Room) => {
    setActiveRoomId(room.id);
    setActiveView('chat');
    setCallViewFocused(false);
    setMobileMenuOpen(false);
    signalingRef.current?.send('room:join', { roomId: room.id });
  };

  const handleSendMessage = (roomId: string, text: string) => {
    const clientId = createClientId();
    const createdAt = new Date().toISOString();

    if (!isOnline || wsStatus !== 'connected') {
      const nextQueue = enqueueOfflineMessage({ clientId, roomId, text, createdAt });
      setPendingQueueCount(nextQueue.length);
      if (currentUser) {
        const localMsg: ChatMessage = {
          id: clientId,
          roomId,
          senderEmail: currentUser.email,
          senderName: currentUser.displayName,
          senderPhoto: currentUser.photoURL,
          text,
          kind: 'text',
          createdAt,
          pending: true,
        };
        setMessagesByRoom((prev) => ({
          ...prev,
          [roomId]: [...(prev[roomId] || []), localMsg],
        }));
      }
      showToast('Sin conexión: mensaje guardado en cola para enviarse al volver la señal.');
      return;
    }

    signalingRef.current?.send('chat:send', {
      roomId,
      text,
      clientId,
    });
  };

  const handleTyping = (roomId: string, isTyping: boolean) => {
    signalingRef.current?.send('chat:typing', { roomId, isTyping });
  };

  const startCallInRoom = (room: Room, mode: CallMode, targetEmail?: string) => {
    setCallNotice(null);
    setActiveCall({ roomId: room.id, roomName: room.name, mode });
    setCallViewFocused(true);
    setCameraEnabled(mode === 'video');
    setMicEnabled(true);
    setScreenSharing(false);
    setMobileMenuOpen(false);

    signalingRef.current?.send('call:invite', {
      roomId: room.id,
      mode,
      targetEmail: targetEmail || (room.type === 'dm'
        ? room.participants.find((p) => p !== currentUser?.email) || null
        : null),
    });

    void rtcRef.current?.joinCall(room.id, mode, selfConnIdRef.current);
  };

  const joinCallByRoomId = (roomId: string, mode: CallMode) => {
    const room = rooms.find((r) => r.id === roomId) || {
      id: roomId,
      name: roomId.replace(/-/g, ' '),
      description: '',
      type: 'channel' as const,
      participants: [],
      createdBy: '',
      createdAt: new Date().toISOString(),
    };
    setActiveRoomId(room.id);
    setCallNotice(null);
    setActiveCall({ roomId: room.id, roomName: room.name, mode });
    setCallViewFocused(true);
    setCameraEnabled(mode === 'video');
    setMicEnabled(true);
    setScreenSharing(false);
    void rtcRef.current?.joinCall(room.id, mode, selfConnIdRef.current);
  };

  const handleAcceptIncoming = (call: IncomingCallPayload) => {
    setIncomingCall(null);
    signalingRef.current?.send('call:accept', { callId: call.callId });
    setActiveRoomId(call.roomId);
    setCallNotice(null);
    setActiveCall({ roomId: call.roomId, roomName: call.roomName, mode: call.mode });
    setCallViewFocused(true);
    setCameraEnabled(call.mode === 'video');
    setMicEnabled(true);
    setScreenSharing(false);
    void rtcRef.current?.joinCall(call.roomId, call.mode, selfConnIdRef.current);
  };

  const handleRejectIncoming = (call: IncomingCallPayload) => {
    setIncomingCall(null);
    signalingRef.current?.send('call:reject', { callId: call.callId });
  };

  const handleHangup = () => {
    rtcRef.current?.leaveCall();
    setActiveCall(null);
    setCallViewFocused(false);
    setScreenSharing(false);
    setCallNotice(null);
  };

  const handleToggleMic = () => {
    if (!rtcRef.current) return;
    setMicEnabled(rtcRef.current.toggleMic());
  };

  const handleToggleCamera = async () => {
    if (!rtcRef.current) return;
    const enabled = await rtcRef.current.toggleCamera();
    setCameraEnabled(enabled);
  };

  const handleToggleScreenShare = async () => {
    if (!rtcRef.current) return;
    const sharing = await rtcRef.current.toggleScreenShare();
    setScreenSharing(sharing);
  };

  const handleCreateRoom = (e: FormEvent) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    signalingRef.current?.send('room:create', {
      name: newRoomName.trim(),
      description: newRoomDesc.trim(),
    });
    setNewRoomName('');
    setNewRoomDesc('');
    setCreateRoomOpen(false);
    setActiveView('chat');
    setCallViewFocused(false);
  };

  const handleOpenDm = (email: string, name?: string) => {
    signalingRef.current?.send('room:open-dm', {
      targetEmail: email.trim().toLowerCase(),
      targetName: name || email.split('@')[0],
    });
  };

  const handleNewDmSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!newDmEmail.trim()) return;
    handleOpenDm(newDmEmail.trim());
    setNewDmEmail('');
    setNewDmOpen(false);
  };

  const prepareGmailCallInvite = (room: Room, prefillEmail = '') => {
    if (currentUser?.isLocal) {
      showToast(
        'En modo red local sin internet Gmail está desactivado. Usa el botón "Enlace" para compartir la sala.',
        'info'
      );
      return;
    }
    setInviteModalRoom(room);
    setInviteEmail(prefillEmail);
  };

  const handleInviteModalSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!inviteModalRoom || !inviteEmail.trim()) return;
    const roomUrl = `${window.location.origin}/?room=${encodeURIComponent(
      inviteModalRoom.id
    )}&joinCall=video`;
    setPendingGmail({
      to: inviteEmail.trim(),
      subject: `Invitación a videollamada en ${inviteModalRoom.name}`,
      body: `Hola,\n\nTe invito a unirte a una videollamada en vivo en la sala "${inviteModalRoom.name}" desde nuestro servidor Enlace.\n\nEnlace para entrar directamente:\n${roomUrl}\n\nEnviado por ${currentUser?.displayName || 'Enlace'} (${currentUser?.email || ''}).`,
      contextLabel: `Se enviará una invitación con el enlace de la sala "${inviteModalRoom.name}" usando tu cuenta real de Gmail.`,
    });
    setInviteModalRoom(null);
    setInviteEmail('');
  };

  const handleConfirmSendGmail = async () => {
    if (!pendingGmail || !token) return;
    setSendingGmail(true);
    try {
      await sendGmailMessage(token, {
        to: pendingGmail.to,
        subject: pendingGmail.subject,
        body: pendingGmail.body,
        replyToThreadId: pendingGmail.replyToThreadId,
      });
      setPendingGmail(null);
      setGmailRefreshKey((k) => k + 1);
      showToast('Correo enviado correctamente desde tu cuenta de Gmail.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setPendingGmail(null);
        handleAuthExpired();
        return;
      }
      showToast(
        err instanceof Error ? err.message : 'No se pudo enviar el correo por Gmail.',
        'error'
      );
    } finally {
      setSendingGmail(false);
    }
  };

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || null,
    [rooms, activeRoomId]
  );

  const channelRooms = useMemo(() => rooms.filter((r) => r.type === 'channel'), [rooms]);
  const dmRooms = useMemo(() => rooms.filter((r) => r.type === 'dm'), [rooms]);

  const distinctOnlineOthers = useMemo(() => {
    const map = new Map<string, OnlineUser>();
    for (const u of onlineUsers) {
      if (u.email !== currentUser?.email && !map.has(u.email)) {
        map.set(u.email, u);
      }
    }
    return Array.from(map.values());
  }, [onlineUsers, currentUser?.email]);

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <p className="text-sm text-slate-600">Verificando sesión...</p>
      </div>
    );
  }

  if (standaloneP2P) {
    return (
      <DirectP2PView
        standalone
        onBack={() => setStandaloneP2P(false)}
      />
    );
  }

  if (needsAuth || !token || !currentUser) {
    return (
      <SignedOutLanding
        onSignIn={handleLogin}
        onLocalSignIn={(name) => void handleLocalSignIn(name)}
        onOpenDirectP2P={() => setStandaloneP2P(true)}
        isSigningIn={isLoggingIn}
        isLocalSigningIn={isLocalLoggingIn}
        notice={authNotice}
      />
    );
  }

  const wsDotClass =
    wsStatus === 'connected'
      ? 'bg-emerald-500'
      : wsStatus === 'reconnecting' || wsStatus === 'connecting'
        ? 'bg-amber-500'
        : 'bg-rose-500';

  const wsText =
    wsStatus === 'connected'
      ? 'Servidor conectado'
      : wsStatus === 'reconnecting'
        ? 'Reconectando...'
        : wsStatus === 'connecting'
          ? 'Conectando...'
          : 'Desconectado';

  const sidebarContent = (
    <div className="h-full flex flex-col bg-[#F8FAFC] border-r border-slate-200 w-[264px] shrink-0">
      <div className="px-4 h-16 border-b border-slate-200 flex items-center justify-between gap-3">
        <span
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Enlace
        </span>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-600" title={wsText}>
          <span className={`h-2 w-2 rounded-full ${wsDotClass}`} aria-hidden="true" />
          <span className="whitespace-nowrap">{wsStatus === 'connected' ? 'En línea' : wsText}</span>
        </div>
      </div>

      <nav className="p-2.5 space-y-0.5 border-b border-slate-200">
        {[
          { id: 'chat' as const, label: 'Mensajes', icon: MessageSquare },
          { id: 'calls' as const, label: 'Llamadas', icon: Phone },
          { id: 'gmail' as const, label: 'Gmail', icon: Mail },
          { id: 'p2p' as const, label: 'Directo P2P', icon: Link2 },
          { id: 'network' as const, label: 'Red y servidor', icon: Server },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id && !callViewFocused;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveView(item.id);
                setCallViewFocused(false);
                setMobileMenuOpen(false);
              }}
              className={`w-full h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-2.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {item.label}
            </button>
          );
        })}
      </nav>

      <div className="flex-1 overflow-y-auto p-3 space-y-5">
        <div>
          <div className="px-2 mb-1.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Salas</span>
            <button
              type="button"
              onClick={() => setCreateRoomOpen(true)}
              aria-label="Crear sala"
              className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-0.5">
            {channelRooms.map((room) => {
              const selected = activeRoomId === room.id && activeView === 'chat' && !callViewFocused;
              return (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => selectRoom(room)}
                  className={`w-full h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors truncate ${
                    selected
                      ? 'bg-white text-slate-900 border border-slate-200 shadow-[0_1px_1px_rgba(0,0,0,0.03)]'
                      : 'text-slate-700 hover:bg-slate-200/60'
                  }`}
                >
                  <Hash className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{room.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="px-2 mb-1.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Mensajes directos</span>
            <button
              type="button"
              onClick={() => setNewDmOpen(true)}
              aria-label="Nuevo mensaje directo"
              className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-0.5">
            {dmRooms.length === 0 ? (
              <p className="px-2 text-[11px] text-slate-400">Inicia un chat por correo.</p>
            ) : (
              dmRooms.map((room) => {
                const selected = activeRoomId === room.id && activeView === 'chat' && !callViewFocused;
                return (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => selectRoom(room)}
                    className={`w-full h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors truncate ${
                      selected
                        ? 'bg-white text-slate-900 border border-slate-200'
                        : 'text-slate-700 hover:bg-slate-200/60'
                    }`}
                  >
                    <UserIcon className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{room.name}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div>
          <div className="px-2 mb-1.5">
            <span className="text-xs font-semibold text-slate-500">
              Conectados ({distinctOnlineOthers.length})
            </span>
          </div>
          {distinctOnlineOthers.length === 0 ? (
            <p className="px-2 text-[11px] text-slate-400">
              Solo tú por ahora. Comparte el enlace de una sala o invita por Gmail.
            </p>
          ) : (
            <div className="space-y-1">
              {distinctOnlineOthers.map((u) => (
                <div
                  key={u.connId}
                  className="px-2 py-1.5 rounded-lg hover:bg-slate-200/60 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenDm(u.email, u.displayName)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                  >
                    <Avatar name={u.displayName} src={u.photoURL} size="sm" />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-800 truncate">{u.displayName}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {u.inCall ? 'En llamada' : u.email}
                      </p>
                    </div>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="px-3 pb-2.5 pt-1 border-t border-slate-200/80 bg-[#F8FAFC]">
        <PWAInstallButton compact />
      </div>

      <div className="p-3 border-t border-slate-200 flex items-center justify-between gap-2.5 bg-white">
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar name={currentUser.displayName} src={currentUser.photoURL} size="sm" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {currentUser.displayName}
            </p>
            <p className="text-[11px] text-slate-500 truncate">{currentUser.email}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          aria-label="Cerrar sesión"
          title="Cerrar sesión"
          className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-white text-[#0F172A]">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex h-full">{sidebarContent}</aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div className="relative z-10 h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main content area */}
      <main className="flex-1 min-w-0 flex flex-col h-full">
        {/* Mobile header */}
        <div className="md:hidden h-14 px-4 border-b border-slate-200 flex items-center justify-between bg-[#F8FAFC]">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir menú"
            className="p-2 rounded-lg text-slate-700 hover:bg-slate-200"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span
            className="text-base font-bold text-slate-900"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Enlace
          </span>
          <span className="w-9" />
        </div>

        {/* Floating return-to-call banner when navigating away during an active call */}
        {activeCall && !callViewFocused && (
          <div className="px-4 py-2 bg-[#0F172A] text-white flex items-center justify-between gap-3 text-xs shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Video className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">
                Llamada activa en <strong>{activeCall.roomName}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCallViewFocused(true)}
                className="px-3 py-1 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] font-semibold whitespace-nowrap"
              >
                Volver a llamada
              </button>
              <button
                type="button"
                onClick={handleHangup}
                className="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-700 font-semibold whitespace-nowrap"
              >
                Colgar
              </button>
            </div>
          </div>
        )}

        {/* Offline / pending queue banner */}
        {(!isOnline || pendingQueueCount > 0) && (
          <div
            role="status"
            className="px-4 py-2 bg-amber-50 text-amber-900 border-b border-amber-200 text-xs flex items-center justify-between gap-3 shrink-0"
          >
            <span>
              {!isOnline
                ? 'Modo sin conexión — mostrando salas guardadas.'
                : 'Sincronizando mensajes pendientes...'}
              {pendingQueueCount > 0
                ? ` · ${pendingQueueCount} mensaje${pendingQueueCount === 1 ? '' : 's'} en cola`
                : ''}
            </span>
          </div>
        )}

        {/* Active toast notice */}
        {toast && (
          <div
            role="status"
            className={`px-4 py-2.5 text-xs flex items-center justify-between gap-3 border-b shrink-0 ${
              toast.tone === 'error'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-slate-900 text-white border-slate-800'
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Cerrar notificación"
              className="opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Viewport body */}
        <div className="flex-1 min-h-0">
          {activeCall && callViewFocused ? (
            <CallStage
              roomId={activeCall.roomId}
              roomName={activeCall.roomName}
              mode={activeCall.mode}
              currentUser={currentUser}
              localStream={localStream}
              remotePeers={remotePeers}
              micEnabled={micEnabled}
              cameraEnabled={cameraEnabled}
              screenSharing={screenSharing}
              rtcStats={rtcStats}
              turnConfigured={turnConfigured}
              notice={callNotice}
              onToggleMic={handleToggleMic}
              onToggleCamera={() => void handleToggleCamera()}
              onToggleScreenShare={() => void handleToggleScreenShare()}
              onHangup={handleHangup}
              onInviteViaGmail={() => {
                const room = rooms.find((r) => r.id === activeCall.roomId) || {
                  id: activeCall.roomId,
                  name: activeCall.roomName,
                  description: '',
                  type: 'channel' as const,
                  participants: [],
                  createdBy: currentUser.email,
                  createdAt: new Date().toISOString(),
                };
                prepareGmailCallInvite(room);
              }}
              onDismissNotice={() => setCallNotice(null)}
            />
          ) : activeView === 'chat' ? (
            <ChatView
              room={activeRoom}
              messages={activeRoom ? messagesByRoom[activeRoom.id] || [] : []}
              currentUser={currentUser}
              typingUsers={
                activeRoom
                  ? Object.values(typingByRoom[activeRoom.id] || {})
                  : []
              }
              onSendMessage={handleSendMessage}
              onTyping={handleTyping}
              onStartCall={(room, mode) => startCallInRoom(room, mode)}
              onInviteViaGmail={(room) => prepareGmailCallInvite(room)}
            />
          ) : activeView === 'calls' ? (
            <CallsHistoryView
              callLogs={callLogs}
              onRedial={(roomId, mode) => joinCallByRoomId(roomId, mode)}
            />
          ) : activeView === 'gmail' ? (
            currentUser.isLocal ? (
              <div className="h-full flex items-center justify-center p-8 bg-white">
                <div className="max-w-md text-center space-y-4 border border-slate-200 rounded-xl p-8 bg-slate-50/50">
                  <Mail className="h-7 w-7 text-slate-400 mx-auto" />
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      Gmail no disponible en modo red local
                    </h3>
                    <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                      Estás conectado sin Google para usar llamadas, videollamadas y chat en red
                      local sin internet. Cuando tengas acceso a internet, cierra sesión y entra con
                      Google para leer y enviar correos desde Gmail.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="h-9 px-4 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
                  >
                    Cambiar a cuenta de Google
                  </button>
                </div>
              </div>
            ) : (
              <GmailView
                token={token}
                activeRoom={activeRoom}
                onAuthExpired={handleAuthExpired}
                onRequestSendEmail={(payload) => setPendingGmail(payload)}
                onOpenDmWithContact={(email, name) => handleOpenDm(email, name)}
                onStartVideoInvite={(email) => {
                  const targetRoom = activeRoom || channelRooms[0];
                  if (targetRoom) {
                    prepareGmailCallInvite(targetRoom, email);
                  }
                }}
                sentRefreshKey={gmailRefreshKey}
              />
            )
          ) : activeView === 'p2p' ? (
            <DirectP2PView />
          ) : (
            <NetworkArchitectureView token={token} wsStatus={wsStatus} />
          )}
        </div>
      </main>

      {/* Incoming call ringing modal */}
      <IncomingCallModal
        call={incomingCall}
        onAccept={handleAcceptIncoming}
        onReject={handleRejectIncoming}
      />

      {/* Mandatory explicit Gmail confirmation modal */}
      <ConfirmGmailModal
        pending={pendingGmail}
        sending={sendingGmail}
        onCancel={() => setPendingGmail(null)}
        onConfirm={() => void handleConfirmSendGmail()}
      />

      {/* Create Room modal */}
      {createRoomOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Crear sala"
        >
          <form
            onSubmit={handleCreateRoom}
            className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Nueva sala</h3>
              <button
                type="button"
                onClick={() => setCreateRoomOpen(false)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Nombre</label>
                <input
                  type="text"
                  required
                  maxLength={48}
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="Ej. Diseño, Soporte, Proyecto X"
                  className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Descripción (opcional)
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={newRoomDesc}
                  onChange={(e) => setNewRoomDesc(e.target.value)}
                  placeholder="Para qué se usará esta sala"
                  className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateRoomOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF]"
              >
                Crear sala
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New DM modal */}
      {newDmOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Nuevo mensaje directo"
        >
          <form
            onSubmit={handleNewDmSubmit}
            className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Mensaje directo</h3>
              <button
                type="button"
                onClick={() => setNewDmOpen(false)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Correo de Gmail del contacto
              </label>
              <input
                type="email"
                required
                value={newDmEmail}
                onChange={(e) => setNewDmEmail(e.target.value)}
                placeholder="nombre@gmail.com"
                className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewDmOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF]"
              >
                Abrir chat
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Invite via Gmail modal */}
      {inviteModalRoom && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Invitar por Gmail"
        >
          <form
            onSubmit={handleInviteModalSubmit}
            className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Invitar a {inviteModalRoom.name}
              </h3>
              <button
                type="button"
                onClick={() => setInviteModalRoom(null)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-2.5">
              <label className="block text-xs font-medium text-slate-600">
                Correo destinatario
              </label>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="invitado@gmail.com"
                className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
              />
              <p className="text-[11px] text-slate-500">
                En el siguiente paso podrás revisar el mensaje completo antes de enviarlo desde tu
                cuenta de Gmail.
              </p>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setInviteModalRoom(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg hover:bg-[#1E40AF]"
              >
                Revisar invitación
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
