export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

type EventHandler = (payload: any) => void;

export class SignalingClient {
  private ws: WebSocket | null = null;
  private token: string | null = null;
  private listeners = new Map<string, Set<EventHandler>>();
  private statusListeners = new Set<(status: ConnectionStatus) => void>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private shouldReconnect = false;
  private pendingQueue: Array<{ event: string; payload: Record<string, unknown> }> = [];
  private isAuthed = false;
  public status: ConnectionStatus = 'disconnected';

  private setStatus(next: ConnectionStatus): void {
    this.status = next;
    for (const cb of this.statusListeners) {
      cb(next);
    }
  }

  public onStatus(cb: (status: ConnectionStatus) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.status);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  public on(event: string, handler: EventHandler): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  private emitLocal(event: string, payload: unknown): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      fn(payload);
    }
  }

  public connect(token: string): void {
    this.token = token;
    this.shouldReconnect = true;
    this.clearTimers();
    this.openSocket(false);
  }

  private openSocket(isRetry: boolean): void {
    if (!this.token) return;
    this.setStatus(isRetry ? 'reconnecting' : 'connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      this.isAuthed = false;

      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ event: 'auth', payload: { token: this.token } }));
      });

      ws.addEventListener('message', (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data)) as { event?: string; payload?: unknown };
          if (!parsed.event) return;
          if (parsed.event === 'auth:ok') {
            this.isAuthed = true;
            this.reconnectAttempts = 0;
            this.setStatus('connected');
            this.startHeartbeat();
            this.flushQueue();
          }
          if (parsed.event === 'auth:error') {
            this.shouldReconnect = false;
          }
          this.emitLocal(parsed.event, parsed.payload);
        } catch {
          // Ignore malformed server frame
        }
      });

      ws.addEventListener('close', () => {
        this.isAuthed = false;
        this.stopHeartbeat();
        if (this.shouldReconnect) {
          this.scheduleReconnect();
        } else {
          this.setStatus('disconnected');
        }
      });

      ws.addEventListener('error', () => {
        // Close event handles reconnect
      });
    } catch {
      this.scheduleReconnect();
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isAuthed) {
        this.ws.send(JSON.stringify({ event: 'ping', payload: {} }));
      }
    }, 20_000);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.setStatus('reconnecting');
    const delay = Math.min(10_000, 800 * Math.pow(1.6, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldReconnect && this.token) {
        this.openSocket(true);
      }
    }, delay);
  }

  private flushQueue(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isAuthed) return;
    while (this.pendingQueue.length > 0) {
      const msg = this.pendingQueue.shift()!;
      this.ws.send(JSON.stringify(msg));
    }
  }

  public send(event: string, payload: Record<string, unknown> = {}): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isAuthed) {
      this.ws.send(JSON.stringify({ event, payload }));
    } else if (this.shouldReconnect && !event.startsWith('rtc:ice')) {
      if (this.pendingQueue.length < 30) {
        this.pendingQueue.push({ event, payload });
      }
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopHeartbeat();
  }

  public disconnect(): void {
    this.shouldReconnect = false;
    this.token = null;
    this.isAuthed = false;
    this.pendingQueue = [];
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnect');
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.setStatus('disconnected');
  }
}
