import { useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { formatRelativeTime } from './time';

const ONLINE_PRESENCE_CHANNEL = 'app-online-presence';

let activeChannel: RealtimeChannel | null = null;
let activeUserId: string | null = null;
let onlineIds = new Set<string>();
const listeners = new Set<() => void>();

function emitPresenceChange() {
  for (const listener of listeners) {
    listener();
  }
}

function extractOnlineIdsFromState(state: Record<string, Array<Record<string, unknown>>>): Set<string> {
  const next = new Set<string>();
  for (const [key, metas] of Object.entries(state)) {
    if (key) next.add(key);
    if (Array.isArray(metas)) {
      for (const meta of metas) {
        if (typeof meta?.userId === 'string' && meta.userId) {
          next.add(meta.userId);
        }
      }
    }
  }
  return next;
}

export function startGlobalOnlinePresence(userId: string): () => void {
  if (!userId) return () => {};
  if (activeChannel && activeUserId === userId) {
    return () => {};
  }

  if (activeChannel) {
    void activeChannel.untrack().catch(() => {});
    void supabase.removeChannel(activeChannel);
    activeChannel = null;
  }

  activeUserId = userId;
  const channel = supabase.channel(ONLINE_PRESENCE_CHANNEL, {
    config: { presence: { key: userId } },
  });
  activeChannel = channel;

  const syncState = () => {
    const state = channel.presenceState<Record<string, unknown>>();
    onlineIds = extractOnlineIdsFromState(state);
    emitPresenceChange();
  };

  channel
    .on('presence', { event: 'sync' }, syncState)
    .on('presence', { event: 'join' }, syncState)
    .on('presence', { event: 'leave' }, syncState)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel.track({ userId, onlineAt: Date.now() }).catch(() => {});
      }
    });

  const handleVisibility = () => {
    if (!activeChannel || activeChannel !== channel) return;
    if (document.visibilityState === 'visible') {
      void channel.track({ userId, onlineAt: Date.now() }).catch(() => {});
    } else {
      void channel.untrack().catch(() => {});
    }
  };

  document.addEventListener('visibilitychange', handleVisibility);

  return () => {
    document.removeEventListener('visibilitychange', handleVisibility);
    if (activeChannel === channel) {
      activeChannel = null;
      activeUserId = null;
      onlineIds = new Set<string>();
      void channel.untrack().catch(() => {});
      void supabase.removeChannel(channel);
      emitPresenceChange();
    }
  };
}

export function useOnlineUserIds(): Set<string> {
  const [snapshot, setSnapshot] = useState<Set<string>>(() => new Set(onlineIds));

  useEffect(() => {
    const update = () => setSnapshot(new Set(onlineIds));
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);

  return snapshot;
}

export function isUserCurrentlyOnline(
  userId: string | null | undefined,
  liveOnlineIds: Set<string>,
  fallbackOnline?: boolean,
  lastSeenAt?: number | null,
): boolean {
  if (!userId) return false;
  if (liveOnlineIds.has(userId)) return true;
  if (typeof lastSeenAt === 'number' && lastSeenAt > 0) {
    return Date.now() - lastSeenAt <= 2 * 60 * 1000;
  }
  return Boolean(fallbackOnline);
}

export function formatPresenceStatusLabel(
  isOnline: boolean,
  lastSeenAt?: number | null,
): string {
  if (isOnline) return 'Online';
  if (typeof lastSeenAt === 'number' && lastSeenAt > 0) {
    return `Offline · Last seen ${formatRelativeTime(lastSeenAt)}`;
  }
  return 'Offline';
}
