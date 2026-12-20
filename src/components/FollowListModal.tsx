import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import type { UserSummary } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';
import { FollowButton, MutualUnfollowMenu } from './FollowButton';

interface FollowListModalProps {
  mode: 'followers' | 'following' | null;
  userId: string;
  currentUserId: string;
  token: string;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
  onMyFollowingCountChange?: (nextCount: number) => void;
}

export function FollowListModal({
  mode,
  userId,
  currentUserId,
  token,
  onClose,
  onOpenProfile,
  onMyFollowingCountChange,
}: FollowListModalProps) {
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({});
  const [mutualTarget, setMutualTarget] = useState<UserSummary | null>(null);

  const loadList = useCallback(
    async (offset = 0) => {
      if (!mode) return;
      if (offset === 0) {
        setLoading(true);
        setError('');
      } else {
        setLoadingMore(true);
      }
      try {
        const res = await fetchWithTimeout(
          `/api/users/${encodeURIComponent(userId)}/${mode}?limit=20&offset=${offset}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError('Could not load list. Tap to retry.');
          return;
        }
        const incoming = Array.isArray(data.users) ? (data.users as UserSummary[]) : [];
        setUsers((prev) => {
          if (offset === 0) return incoming;
          const seen = new Set(prev.map((u) => u.id));
          return [...prev, ...incoming.filter((u) => !seen.has(u.id))];
        });
        setHasMore(Boolean(data.hasMore));
      } catch {
        setError(
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'No internet. Tap to retry when online.'
            : 'Network took too long. Tap to retry.',
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [mode, userId, token],
  );

  useEffect(() => {
    if (!mode) {
      setUsers([]);
      setHasMore(false);
      setError('');
      setBusyMap({});
      setMutualTarget(null);
      return;
    }
    setUsers([]);
    setHasMore(false);
    setMutualTarget(null);
    void loadList(0);
  }, [mode, loadList]);

  async function toggleFollowUser(target: UserSummary) {
    if (busyMap[target.id] || target.id === currentUserId) return;
    setBusyMap((prev) => ({ ...prev, [target.id]: true }));
    try {
      const res = await fetchWithTimeout(
        `/api/users/${encodeURIComponent(target.id)}/follow`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.following === 'boolean') {
        setUsers((prev) =>
          prev.map((item) =>
            item.id === target.id
              ? {
                  ...item,
                  isFollowing: data.following,
                  isFollowedBy:
                    typeof data.isFollowedBy === 'boolean'
                      ? data.isFollowedBy
                      : item.isFollowedBy,
                }
              : item,
          ),
        );
        if (typeof data.myFollowingCount === 'number' && onMyFollowingCountChange) {
          onMyFollowingCountChange(data.myFollowingCount);
        }
        setMutualTarget((curr) => (curr && curr.id === target.id ? null : curr));
      }
    } catch {
      // Keep previous state on network error
    } finally {
      setBusyMap((prev) => ({ ...prev, [target.id]: false }));
    }
  }

  if (!mode) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'followers' ? 'Followers' : 'Following'}
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] shadow-xl max-h-[80vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#EDE9FE] dark:border-[#2C2342]">
          <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white capitalize">
            {mode}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close list"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-2">
          {loading ? (
            <div className="space-y-3 py-1">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="flex items-center gap-3 p-2">
                  <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-3 w-20 rounded bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : error && users.length === 0 ? (
            <div className="py-6 text-center space-y-3">
              <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">{error}</p>
              <button
                type="button"
                onClick={() => void loadList(0)}
                className="min-h-[40px] px-4 rounded-xl bg-[#4C1D95] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          ) : users.length === 0 ? (
            <p className="py-6 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
              {mode === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
            </p>
          ) : (
            <>
              {users.map((u) => {
                const isSelf = u.id === currentUserId;
                const isFollowing = Boolean(u.isFollowing);
                const isFollowedBy = Boolean(u.isFollowedBy);
                return (
                  <div
                    key={u.id}
                    className="flex items-center gap-3 p-2.5 rounded-2xl hover:bg-[#FAF8FF] dark:hover:bg-[#1F192E] transition-colors"
                  >
                    <Avatar
                      src={u.profilePhoto}
                      alt={u.fullName}
                      size="md"
                      onClick={() => {
                        onClose();
                        onOpenProfile(u.id);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenProfile(u.id);
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <p className="text-sm font-bold text-[#111111] dark:text-white truncate">
                        {u.fullName}
                      </p>
                      <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                        @{u.nickname}
                      </p>
                      <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                        {u.department} - {u.level}
                      </p>
                    </button>
                    {!isSelf && (
                      <FollowButton
                        compact
                        isFollowing={isFollowing}
                        isFollowedBy={isFollowedBy}
                        busy={Boolean(busyMap[u.id])}
                        onClick={() => {
                          if (isFollowing && isFollowedBy) {
                            setMutualTarget(u);
                          } else {
                            void toggleFollowUser(u);
                          }
                        }}
                      />
                    )}
                  </div>
                );
              })}
              {hasMore && (
                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    onClick={() => void loadList(users.length)}
                    disabled={loadingMore}
                    className="min-h-[40px] px-4 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
                  >
                    {loadingMore ? 'Loading more...' : 'Load more'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <MutualUnfollowMenu
        open={Boolean(mutualTarget)}
        nickname={mutualTarget?.nickname || ''}
        busy={Boolean(mutualTarget && busyMap[mutualTarget.id])}
        onCancel={() => setMutualTarget(null)}
        onConfirmUnfollow={() => {
          if (mutualTarget) void toggleFollowUser(mutualTarget);
        }}
      />
    </div>
  );
}
