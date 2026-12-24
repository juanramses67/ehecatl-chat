import type { ChatMessage, Room } from '../types';

const QUEUE_KEY = 'enlace_offline_outbox_v1';
const CACHE_ROOMS_KEY = 'enlace_cached_rooms_v1';
const CACHE_MESSAGES_KEY = 'enlace_cached_messages_v1';

export interface QueuedMessage {
  clientId: string;
  roomId: string;
  text: string;
  createdAt: string;
}

export function loadOfflineQueue(): QueuedMessage[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: QueuedMessage[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items.slice(-100)));
  } catch {
    // Storage quota full or blocked
  }
}

export function enqueueOfflineMessage(item: QueuedMessage): QueuedMessage[] {
  const existing = loadOfflineQueue();
  if (existing.some((q) => q.clientId === item.clientId)) return existing;
  const next = [...existing, item];
  saveOfflineQueue(next);
  return next;
}

export function clearOfflineQueueItem(clientId: string): QueuedMessage[] {
  const next = loadOfflineQueue().filter((q) => q.clientId !== clientId);
  saveOfflineQueue(next);
  return next;
}

export function cacheRoomsAndMessages(
  rooms: Room[],
  messagesByRoom: Record<string, ChatMessage[]>
): void {
  try {
    localStorage.setItem(CACHE_ROOMS_KEY, JSON.stringify(rooms.slice(0, 50)));
    const trimmed: Record<string, ChatMessage[]> = {};
    for (const [roomId, msgs] of Object.entries(messagesByRoom)) {
      trimmed[roomId] = msgs.filter((m) => !m.pending).slice(-80);
    }
    localStorage.setItem(CACHE_MESSAGES_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadCachedRooms(): Room[] {
  try {
    const raw = localStorage.getItem(CACHE_ROOMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadCachedMessages(): Record<string, ChatMessage[]> {
  try {
    const raw = localStorage.getItem(CACHE_MESSAGES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
