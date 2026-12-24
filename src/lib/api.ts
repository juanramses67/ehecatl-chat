import type {
  AppUser,
  CallLog,
  GmailMessageDetail,
  GmailMessageSummary,
  RtcConfigResponse,
  ServerHealthResponse,
} from '../types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new ApiError(data.error || `Error ${res.status} del servidor`, res.status);
  }
  return data;
}

export function createLocalSession(
  displayName: string
): Promise<{ token: string; user: AppUser }> {
  return requestJson<{ token: string; user: AppUser }>('/api/local-session', {
    method: 'POST',
    body: JSON.stringify({ displayName }),
  });
}

export function fetchServerHealth(): Promise<ServerHealthResponse> {
  return requestJson<ServerHealthResponse>('/api/health');
}

export function fetchRtcConfig(token: string): Promise<RtcConfigResponse> {
  return requestJson<RtcConfigResponse>('/api/rtc-config', {}, token);
}

export function fetchCallLogs(token: string): Promise<{ logs: CallLog[] }> {
  return requestJson<{ logs: CallLog[] }>('/api/call-logs', {}, token);
}

export function fetchGmailMessages(
  token: string,
  label: 'INBOX' | 'SENT' | 'ALL',
  query = ''
): Promise<{ messages: GmailMessageSummary[] }> {
  const params = new URLSearchParams({ label });
  if (query.trim()) params.set('q', query.trim());
  return requestJson<{ messages: GmailMessageSummary[] }>(
    `/api/gmail/messages?${params.toString()}`,
    {},
    token
  );
}

export function fetchGmailMessageDetail(
  token: string,
  id: string
): Promise<GmailMessageDetail> {
  return requestJson<GmailMessageDetail>(
    `/api/gmail/messages/${encodeURIComponent(id)}`,
    {},
    token
  );
}

export function sendGmailMessage(
  token: string,
  payload: { to: string; subject: string; body: string; replyToThreadId?: string }
): Promise<{ ok: boolean; id: string; threadId: string }> {
  return requestJson<{ ok: boolean; id: string; threadId: string }>(
    '/api/gmail/send',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}
