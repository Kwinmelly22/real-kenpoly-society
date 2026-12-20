import { useEffect, useState } from 'react';
import { Copy, Loader2, Repeat2, Search, Send, Share2, X } from 'lucide-react';
import type { Post, UserSummary } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';

interface PostShareSheetProps {
  post: Post | null;
  currentUserId: string;
  token: string;
  onClose: () => void;
  onShareCountUpdated: (postId: string, sharesCount: number) => void;
  onRepostUpdated?: (
    postId: string,
    reposted: boolean,
    repostsCount: number,
    repostedAt: number | null,
  ) => void;
  onToast: (msg: string) => void;
}

export function PostShareSheet({
  post,
  currentUserId,
  token,
  onClose,
  onShareCountUpdated,
  onRepostUpdated,
  onToast,
}: PostShareSheetProps) {
  const [mode, setMode] = useState<'menu' | 'forward'>('menu');
  const [reposting, setReposting] = useState(false);
  const [sendingToId, setSendingToId] = useState<string | null>(null);
  const [targets, setTargets] = useState<UserSummary[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSummary[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!post) {
      setMode('menu');
      setSearchQuery('');
      setSearchResults([]);
    }
  }, [post]);

  useEffect(() => {
    if (!post || mode !== 'forward') return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/users/search?q=${encodeURIComponent(q)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = (await res.json().catch(() => ({}))) as { users?: UserSummary[] };
        if (cancelled) return;
        const list = (Array.isArray(data.users) ? data.users : []).filter(
          (u) => u && u.id !== currentUserId,
        );
        setSearchResults(list);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [post, mode, searchQuery, token, currentUserId]);

  if (!post) return null;

  async function recordRealShare(postId: string) {
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(postId)}/share`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) return;
      const data = (await res.json().catch(() => ({}))) as { sharesCount?: number };
      if (typeof data.sharesCount === 'number') {
        onShareCountUpdated(postId, data.sharesCount);
      }
    } catch {
      // Non-blocking after share succeeded
    }
  }

  async function handleToggleRepost() {
    if (!post || reposting) return;
    setReposting(true);
    try {
      const res = await fetchWithTimeout(
        `/api/posts/${encodeURIComponent(post.id)}/repost`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        onToast(err.error || 'Could not update repost.');
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        reposted?: boolean;
        repostsCount?: number;
        repostedAt?: number | null;
      };
      const reposted = Boolean(data.reposted);
      const repostsCount =
        typeof data.repostsCount === 'number' ? data.repostsCount : post.repostsCount ?? 0;
      const repostedAt = typeof data.repostedAt === 'number' ? data.repostedAt : null;
      onRepostUpdated?.(post.id, reposted, repostsCount, repostedAt);
      onToast(reposted ? 'Reposted to your profile!' : 'Removed from your Reposts.');
      onClose();
    } catch {
      onToast('Network error updating repost.');
    } finally {
      setReposting(false);
    }
  }

  async function handleOpenForward() {
    setMode('forward');
    setSearchQuery('');
    setSearchResults([]);
    setLoadingTargets(true);
    try {
      const [threadsRes, followingRes] = await Promise.all([
        fetchWithTimeout(
          '/api/messages/threads?limit=30&offset=0',
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        ).catch(() => null),
        fetchWithTimeout(
          `/api/users/${encodeURIComponent(currentUserId)}/following?limit=50&offset=0`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        ).catch(() => null),
      ]);
      const threadsData = threadsRes
        ? ((await threadsRes.json().catch(() => ({}))) as {
            threads?: Array<{ user: UserSummary }>;
          })
        : {};
      const followingData = followingRes
        ? ((await followingRes.json().catch(() => ({}))) as {
            users?: UserSummary[];
          })
        : {};
      const merged = new Map<string, UserSummary>();
      for (const t of Array.isArray(threadsData.threads) ? threadsData.threads : []) {
        if (t?.user?.id && t.user.id !== currentUserId) merged.set(t.user.id, t.user);
      }
      for (const u of Array.isArray(followingData.users) ? followingData.users : []) {
        if (u?.id && u.id !== currentUserId && !merged.has(u.id)) merged.set(u.id, u);
      }
      setTargets(Array.from(merged.values()));
    } catch {
      setTargets([]);
    } finally {
      setLoadingTargets(false);
    }
  }

  async function handleForwardToUser(target: UserSummary) {
    if (!post || sendingToId) return;
    setSendingToId(target.id);
    try {
      const link = `${window.location.origin}/?post=${encodeURIComponent(post.id)}`;
      const summary = post.caption
        ? `${post.caption.slice(0, 140)}${post.caption.length > 140 ? '...' : ''}`
        : `a ${post.type} post`;
      const content = `Shared @${post.author.nickname}'s post: "${summary}"\n${link}`;
      const res = await fetchWithTimeout(
        `/api/messages/${encodeURIComponent(target.id)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ type: 'text', content }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      if (!res.ok) {
        onToast('Could not forward post.');
        return;
      }
      await recordRealShare(post.id);
      onToast(`Forwarded to ${target.fullName}`);
      onClose();
    } catch {
      onToast('Network error forwarding post.');
    } finally {
      setSendingToId(null);
    }
  }

  async function handleCopyLink() {
    if (!post) return;
    const link = `${window.location.origin}/?post=${encodeURIComponent(post.id)}`;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(link);
        await recordRealShare(post.id);
        onToast('Post link copied.');
        onClose();
        return;
      }
      onToast(link);
      onClose();
    } catch {
      onToast('Could not copy link.');
    }
  }

  async function handleNativeShare() {
    if (!post || typeof navigator.share !== 'function') return;
    const shareText = `${post.author.fullName} (@${post.author.nickname}) on Real Kenpoly Society${
      post.caption ? `: "${post.caption}"` : ''
    }`;
    const link = `${window.location.origin}/?post=${encodeURIComponent(post.id)}`;
    try {
      await navigator.share({
        title: 'Real Kenpoly Society',
        text: shareText,
        url: link,
      });
      await recordRealShare(post.id);
      onClose();
    } catch {
      // Cancelled — do NOT increment share count
    }
  }

  const displayedTargets = searchQuery.trim() ? searchResults : targets;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share post"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-sm bg-white dark:bg-[#14121B] rounded-t-3xl sm:rounded-3xl border-t sm:border border-zinc-200 dark:border-[#262332] shadow-2xl overflow-hidden max-h-[80vh] flex flex-col"
      >
        <div className="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700 mx-auto mt-3 sm:hidden" />

        {mode === 'menu' ? (
          <div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] space-y-2">
            <div className="flex items-center justify-between px-1 pb-1">
              <h2 className="font-display text-base font-bold text-zinc-900 dark:text-white">
                Share post
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close share menu"
                className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-zinc-500 hover:bg-zinc-100 dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <button
              type="button"
              disabled={reposting}
              onClick={() => void handleToggleRepost()}
              className="w-full min-h-[50px] px-4 rounded-2xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-55 text-white text-sm font-bold flex items-center gap-3 transition-colors cursor-pointer"
            >
              {reposting ? <Loader2 size={18} className="animate-spin" /> : <Repeat2 size={18} />}
              <span>
                {reposting
                  ? post.repostedByMe
                    ? 'Removing repost...'
                    : 'Reposting...'
                  : post.repostedByMe
                    ? 'Unrepost'
                    : 'Repost'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleOpenForward()}
              className="w-full min-h-[50px] px-4 rounded-2xl bg-[#F5F3FF] hover:bg-[#EDE9FE] dark:bg-[#231B36] dark:hover:bg-[#2F2447] text-[#6D28D9] dark:text-[#C4B5FD] text-sm font-bold flex items-center gap-3 transition-colors cursor-pointer"
            >
              <Send size={17} />
              <span>Forward to Chat</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="w-full min-h-[50px] px-4 rounded-2xl bg-zinc-100 hover:bg-zinc-200/80 dark:bg-[#1E1A2A] dark:hover:bg-[#292338] text-zinc-900 dark:text-white text-sm font-bold flex items-center gap-3 transition-colors cursor-pointer"
            >
              <Copy size={17} className="text-[#7C3AED] dark:text-[#A855F7]" />
              <span>Copy Link</span>
            </button>

            {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
              <button
                type="button"
                onClick={() => void handleNativeShare()}
                className="w-full min-h-[50px] px-4 rounded-2xl bg-zinc-100 hover:bg-zinc-200/80 dark:bg-[#1E1A2A] dark:hover:bg-[#292338] text-zinc-900 dark:text-white text-sm font-bold flex items-center gap-3 transition-colors cursor-pointer"
              >
                <Share2 size={17} className="text-[#7C3AED] dark:text-[#A855F7]" />
                <span>More Options</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col max-h-[75vh]">
            <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-100 dark:border-[#262332]">
              <h2 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
                Forward to Chat
              </h2>
              <button
                type="button"
                onClick={() => setMode('menu')}
                aria-label="Back to share menu"
                className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-zinc-500 hover:bg-zinc-100 dark:hover:bg-[#231B36] cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="px-3 pt-3 pb-2 border-b border-zinc-100 dark:border-[#262332]">
              <div className="relative">
                <Search
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search people..."
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-zinc-100 dark:bg-[#1E1A2A] border border-zinc-200 dark:border-[#34294D] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:border-[#7C3AED]"
                />
              </div>
            </div>
            <div className="overflow-y-auto p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] space-y-1.5 flex-1">
              {(searchQuery.trim() ? searching : loadingTargets) ? (
                <p className="py-8 text-center text-xs text-zinc-500">Loading people...</p>
              ) : displayedTargets.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">
                  {searchQuery.trim() ? 'No people found.' : 'No chats or following yet.'}
                </p>
              ) : (
                displayedTargets.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    disabled={Boolean(sendingToId)}
                    onClick={() => void handleForwardToUser(target)}
                    className="w-full p-2.5 rounded-xl bg-zinc-50 dark:bg-[#1E1A2A] hover:bg-[#F5F3FF] dark:hover:bg-[#2A2042] disabled:opacity-50 flex items-center gap-3 text-left transition-colors cursor-pointer"
                  >
                    <Avatar src={target.profilePhoto} alt={target.fullName} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                        {target.fullName}
                      </p>
                      <p className="text-xs text-[#7C3AED] dark:text-[#C4B5FD] truncate">
                        @{target.nickname}
                      </p>
                    </div>
                    {sendingToId === target.id ? (
                      <Loader2 size={16} className="animate-spin text-[#7C3AED] shrink-0" />
                    ) : (
                      <Send size={16} className="text-[#7C3AED] dark:text-[#A855F7] shrink-0" />
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
