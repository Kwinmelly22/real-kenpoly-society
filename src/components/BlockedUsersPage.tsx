import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { UserSummary } from '../types';
import { fetchWithTimeout } from '../utils/network';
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
  const [unblockingId, setUnblockingId] = useState<string | null>(null);

  const loadBlocked = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchWithTimeout(
        '/api/blocks',
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        5000,
      );
      const data = await res.json().catch(() => ({ users: [] }));
      setUsers(Array.isArray(data.users) ? (data.users as UserSummary[]) : []);
    } catch {
      setUsers([]);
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
          <p className="py-8 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
            Loading blocked users...
          </p>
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
