import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type { UserSummary } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';

interface BlockedUsersPageProps {
  token: string;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onUnblocked: (nickname: string) => void;
}

export function BlockedUsersPage({
  token,
  onBack,
  onOpenProfile,
  onUnblocked,
}: BlockedUsersPageProps) {
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unblockingId, setUnblockingId] = useState<string | null>(null);

  const loadBlocked = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchWithTimeout(
        '/api/blocks',
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({ users: [] }));
      if (!res.ok) {
        setError('Could not load blocked users. Tap to retry.');
        return;
      }
      setUsers(Array.isArray(data.users) ? (data.users as UserSummary[]) : []);
    } catch {
      setError('Could not load blocked users. Tap to retry.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadBlocked();
  }, [loadBlocked]);

  async function handleUnblock(user: UserSummary) {
    if (unblockingId) return;
    setUnblockingId(user.id);
    try {
      const res = await fetchWithTimeout(`/api/users/${encodeURIComponent(user.id)}/block`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setUsers((prev) => prev.filter((u) => u.id !== user.id));
        onUnblocked(user.nickname);
      }
    } finally {
      setUnblockingId(null);
    }
  }

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Settings"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white">
          Blocked Users
        </h1>
      </div>

      <div className="p-4">
        {loading ? (
          <div aria-label="Loading blocked users" className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3 flex-1">
                  <div className="w-11 h-11 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                  <div className="space-y-2 flex-1">
                    <div className="h-3.5 w-32 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-2.5 w-20 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  </div>
                </div>
                <div className="h-9 w-20 rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
              </div>
            ))}
          </div>
        ) : error && users.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
              {error}
            </p>
            <button
              type="button"
              onClick={() => void loadBlocked()}
              className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={15} />
              <span>Retry</span>
            </button>
          </div>
        ) : users.length === 0 ? (
          <p className="py-10 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
            No blocked users.
          </p>
        ) : (
          <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
            {users.map((u) => (
              <div key={u.id} className="flex items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    src={u.profilePhoto}
                    alt={u.fullName}
                    size="md"
                    onClick={() => onOpenProfile(u.id)}
                  />
                  <button
                    type="button"
                    onClick={() => onOpenProfile(u.id)}
                    className="min-w-0 text-left cursor-pointer"
                  >
                    <p className="text-sm font-bold text-[#111111] dark:text-white hover:underline truncate">
                      {u.fullName}
                    </p>
                    <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                      @{u.nickname}
                    </p>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleUnblock(u)}
                  disabled={unblockingId === u.id}
                  className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  {unblockingId === u.id ? 'Unblocking...' : 'Unblock'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
