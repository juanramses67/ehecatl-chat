export type AppView = 'chat' | 'calls' | 'gmail' | 'p2p' | 'network';

export interface AppUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  isLocal?: boolean;
}

export interface OnlineUser {
  connId: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  activeRoomId: string | null;
  inCall: boolean;
  joinedAt: string;
}

export interface Room {
  id: string;
  name: string;
  description: string;
  type: 'channel' | 'dm';
  participants: string[];
  createdBy: string;
  createdAt: string;
  lastMessageAt?: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  senderEmail: string;
  senderName: string;
  senderPhoto: string | null;
  text: string;
  kind: 'text' | 'call-event';
  createdAt: string;
  pending?: boolean;
}

export type CallMode = 'audio' | 'video';

export type CallStatus = 'ringing' | 'active' | 'ended' | 'missed' | 'rejected';

export interface CallLog {
  id: string;
  roomId: string;
  roomName: string;
  mode: CallMode;
  initiatorEmail: string;
  initiatorName: string;
  targetEmail: string | null;
  participants: string[];
  status: CallStatus;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number;
}

export interface IncomingCallPayload {
  callId: string;
  roomId: string;
  roomName: string;
  mode: CallMode;
  fromConnId: string;
  fromEmail: string;
  fromName: string;
  fromPhoto: string | null;
}

export interface ActivePeerMediaState {
  connId: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface RtcConfigResponse {
  iceServers: IceServerConfig[];
  turnConfigured: boolean;
  stunCount: number;
  turnCount: number;
  signalingPath: string;
  transportPolicy: 'all';
}

export interface ServerHealthResponse {
  status: 'ok';
  uptimeSeconds: number;
  activeConnections: number;
  onlineUsersCount: number;
  activeRooms: number;
  activeCalls: number;
  turnConfigured: boolean;
  stunServersCount: number;
  nodeVersion: string;
  timestamp: string;
  regionHint: string;
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  from: string;
  fromName: string;
  fromEmail: string;
  to: string;
  subject: string;
  snippet: string;
  date: string;
  unread: boolean;
  labelIds: string[];
}

export interface GmailMessageDetail extends GmailMessageSummary {
  bodyText: string;
}

export interface PendingGmailConfirmation {
  to: string;
  subject: string;
  body: string;
  replyToThreadId?: string;
  contextLabel?: string;
}

export interface RtcPeerStats {
  connId: string;
  displayName: string;
  connectionState: string;
  iceConnectionState: string;
  candidateType: string;
  rttMs: number | null;
  bitrateKbps: number | null;
}
