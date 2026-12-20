import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  Flame,
  HeartHandshake,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Search,
  ShoppingBag,
  User as UserIcon,
  X,
} from 'lucide-react';
import type {
  GlobalSearchResults,
  SearchExploreKind,
  SearchExploreResult,
  SearchStatusResult,
  UserSummary,
} from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { formatRelativeTime } from '../utils/time';
import { Avatar } from './Avatar';
import { FollowButton, MutualUnfollowMenu } from './FollowButton';

type SearchTab = 'all' | 'users' | 'posts' | 'statuses' | 'explore';

interface SearchPageProps {
  token: string;
  currentUserId: string;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenPost: (postId: string) => void;
  onOpenStatus: (userId: string) => void;
  onOpenEvent: (eventId: string) => void;
  onOpenMarketplace: (itemId: string) => void;
  onOpenRealGist: () => void;
  onOpenCrushAnonymous: () => void;
  onOpenSchoolUpdates: () => void;
}

const EXPLORE_KIND_META: Record<SearchExploreKind, { label: string; icon: typeof Calendar }> = {
  event: { label: 'Event', icon: Calendar },
  marketplace: { label: 'Marketplace', icon: ShoppingBag },
  real_gist: { label: 'Real Gist', icon: Flame },
  crush: { label: 'Crush', icon: HeartHandshake },
  anonymous: { label: 'Anonymous', icon: MessageSquare },
  school_update: { label: 'School Updates', icon: Megaphone },
};

const EMPTY_RESULTS: GlobalSearchResults = {
  users: [],
  posts: [],
  statuses: [],
  explore: [],
};

export function SearchPage({
  token,
  currentUserId,
  onBack,
  onOpenProfile,
  onOpenPost,
  onOpenStatus,
  onOpenEvent,
  onOpenMarketplace,
  onOpenRealGist,
  onOpenCrushAnonymous,
  onOpenSchoolUpdates,
}: SearchPageProps) {
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchTab>('all');
  const [results, setResults] = useState<GlobalSearchResults>(EMPTY_RESULTS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [followBusyMap, setFollowBusyMap] = useState<Record<string, boolean>>({});
  const [mutualTarget, setMutualTarget] = useState<UserSummary | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const runSearch = useCallback(
    async (rawQuery: string) => {
      const q = rawQuery.trim();
      const reqId = ++requestIdRef.current;
      if (!q) {
        setResults(EMPTY_RESULTS);
        setSubmittedQuery('');
        setLoading(false);
        setError('');
        return;
      }

      setLoading(true);
      setError('');
      setSubmittedQuery(q);
      try {
        const res = await fetchWithTimeout(
          `/api/search?q=${encodeURIComponent(q)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (reqId !== requestIdRef.current) return;
        const data = (await res.json().catch(() => ({}))) as Partial<GlobalSearchResults> & {
          error?: string;
        };
        if (!res.ok) {
          setError(data.error || 'Search failed. Tap to retry.');
          setResults(EMPTY_RESULTS);
          return;
        }
        setResults({
          users: Array.isArray(data.users) ? data.users : [],
          posts: Array.isArray(data.posts) ? data.posts : [],
          statuses: Array.isArray(data.statuses) ? data.statuses : [],
          explore: Array.isArray(data.explore) ? data.explore : [],
        });
      } catch {
        if (reqId !== requestIdRef.current) return;
        setError('Could not search right now. Check your connection and retry.');
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [token],
  );

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      requestIdRef.current += 1;
      setResults(EMPTY_RESULTS);
      setSubmittedQuery('');
      setLoading(false);
      setError('');
      return;
    }
    const timer = window.setTimeout(() => {
      void runSearch(q);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, runSearch]);

  const totalCount =
    results.users.length +
    results.posts.length +
    results.statuses.length +
    results.explore.length;

  const tabs: Array<{ id: SearchTab; label: string; count: number }> = [
    { id: 'all', label: 'All', count: totalCount },
    { id: 'users', label: 'Users', count: results.users.length },
    { id: 'posts', label: 'Posts', count: results.posts.length },
    { id: 'statuses', label: 'Statuses', count: results.statuses.length },
    { id: 'explore', label: 'Explore', count: results.explore.length },
  ];

  function handleExploreTap(item: SearchExploreResult) {
    switch (item.kind) {
      case 'event':
        onOpenEvent(item.id);
        return;
      case 'marketplace':
        onOpenMarketplace(item.id);
        return;
      case 'real_gist':
        onOpenRealGist();
        return;
      case 'crush':
      case 'anonymous':
        onOpenCrushAnonymous();
        return;
      case 'school_update':
        onOpenSchoolUpdates();
        return;
    }
  }

  async function handleToggleFollowUser(target: UserSummary) {
    if (followBusyMap[target.id] || target.id === currentUserId) return;
    setFollowBusyMap((prev) => ({ ...prev, [target.id]: true }));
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
        setResults((prev) => ({
          ...prev,
          users: prev.users.map((item) =>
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
        }));
        setMutualTarget((curr) => (curr && curr.id === target.id ? null : curr));
      }
    } catch {
      // Keep previous state on network error
    } finally {
      setFollowBusyMap((prev) => ({ ...prev, [target.id]: false }));
    }
  }

  function renderUserRow(u: UserSummary) {
    const isSelf = u.id === currentUserId;
    const isFollowing = Boolean(u.isFollowing);
    const isFollowedBy = Boolean(u.isFollowedBy);
    return (
      <div
        key={u.id}
        className="w-full px-4 py-3 flex items-center gap-3 hover:bg-[#FAF8FF] dark:hover:bg-[#1E1633] transition-colors"
      >
        <button
          type="button"
          onClick={() => onOpenProfile(u.id)}
          className="min-w-0 flex-1 flex items-center gap-3 text-left cursor-pointer"
        >
          <Avatar src={u.profilePhoto} alt={u.fullName} size="md" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">{u.fullName}</p>
            <p className="text-xs font-semibold text-[#7C3AED] dark:text-[#C4B5FD] truncate">
              @{u.nickname}
            </p>
            {(u.department || u.level) && (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                {[u.department, u.level].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
        </button>
        {isSelf ? (
          <UserIcon size={16} className="text-zinc-400 shrink-0" />
        ) : (
          <FollowButton
            compact
            isFollowing={isFollowing}
            isFollowedBy={isFollowedBy}
            busy={Boolean(followBusyMap[u.id])}
            onClick={() => {
              if (isFollowing && isFollowedBy) {
                setMutualTarget(u);
              } else {
                void handleToggleFollowUser(u);
              }
            }}
          />
        )}
      </div>
    );
  }

  function renderStatusRow(st: SearchStatusResult) {
    return (
      <button
        key={st.id}
        type="button"
        onClick={() => onOpenStatus(st.userId)}
        className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-[#FAF8FF] dark:hover:bg-[#1E1633] transition-colors cursor-pointer"
      >
        <Avatar src={st.user.profilePhoto} alt={st.user.fullName} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">
              {st.user.fullName}
            </p>
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
              · {formatRelativeTime(st.createdAt)}
            </span>
          </div>
          <p className="text-xs text-[#7C3AED] dark:text-[#C4B5FD] truncate">
            @{st.user.nickname} · {st.isTextStatus ? 'Text status' : st.mediaType === 'video' ? 'Video status' : 'Photo status'}
          </p>
          {st.caption && (
            <p className="text-xs text-zinc-700 dark:text-zinc-300 line-clamp-2 mt-0.5 break-words">
              {st.caption}
            </p>
          )}
        </div>
        {st.mediaType === 'photo' && st.mediaUrl && (
          <img
            src={st.mediaUrl}
            alt="Status preview"
            className="w-11 h-14 rounded-lg object-cover border border-[#DDD6FE] dark:border-[#34294D] shrink-0"
          />
        )}
      </button>
    );
  }

  function renderExploreRow(item: SearchExploreResult) {
    const meta = EXPLORE_KIND_META[item.kind];
    const Icon = meta.icon;
    return (
      <button
        key={`${item.kind}-${item.id}`}
        type="button"
        onClick={() => handleExploreTap(item)}
        className="w-full px-4 py-3 flex items-start gap-3 text-left hover:bg-[#FAF8FF] dark:hover:bg-[#1E1633] transition-colors cursor-pointer"
      >
        <div className="w-10 h-10 rounded-xl bg-[#F3EFFA] dark:bg-[#281F3D] text-[#7C3AED] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
          <Icon size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#7C3AED] dark:text-[#C4B5FD]">
              {meta.label}
            </span>
            <span className="text-[11px] text-zinc-400">· {formatRelativeTime(item.createdAt)}</span>
          </div>
          <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">{item.title}</p>
          {item.subtitle && (
            <p className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 truncate">
              {item.subtitle}
            </p>
          )}
          {item.snippet && (
            <p className="text-xs text-zinc-700 dark:text-zinc-300 line-clamp-2 mt-0.5 break-words">
              {item.snippet}
            </p>
          )}
        </div>
        {item.imageUrl && (
          <img
            src={item.imageUrl}
            alt={item.title}
            className="w-12 h-12 rounded-lg object-cover border border-zinc-200 dark:border-[#34294D] shrink-0"
          />
        )}
      </button>
    );
  }

  const showUsers = activeTab === 'all' || activeTab === 'users';
  const showPosts = activeTab === 'all' || activeTab === 'posts';
  const showStatuses = activeTab === 'all' || activeTab === 'statuses';
  const showExplore = activeTab === 'all' || activeTab === 'explore';

  const visibleCount =
    (showUsers ? results.users.length : 0) +
    (showPosts ? results.posts.length : 0) +
    (showStatuses ? results.statuses.length : 0) +
    (showExplore ? results.explore.length : 0);

  return (
    <section className="min-h-[calc(100vh-8rem)] bg-white dark:bg-[#14121B] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Top Search Bar */}
      <div className="sticky top-14 z-20 bg-white/95 dark:bg-[#14121B]/95 backdrop-blur-md border-b border-[#EDE9FE] dark:border-[#2C2342] px-3 py-3 space-y-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query);
          }}
          className="flex items-center gap-2"
        >
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-zinc-900 dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] shrink-0 cursor-pointer"
          >
            <ArrowLeft size={20} />
          </button>

          <div className="flex-1 min-w-0 relative">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7C3AED] dark:text-[#C4B5FD] pointer-events-none"
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search users, posts, statuses, Explore..."
              aria-label="Search Real Kenpoly Society"
              className="w-full min-h-[42px] pl-10 pr-9 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B152A] text-sm text-zinc-900 dark:text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-zinc-500 hover:bg-[#EDE9FE] dark:hover:bg-[#2C2342] cursor-pointer"
              >
                <X size={15} />
              </button>
            )}
          </div>
        </form>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-bold whitespace-nowrap transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-[#7C3AED] text-white'
                    : 'bg-[#F5F3FF] dark:bg-[#1E1633] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE] dark:hover:bg-[#2A2044]'
                }`}
              >
                <span>{tab.label}</span>
                {submittedQuery && (
                  <span
                    className={`text-[10px] tabular-nums ${
                      active ? 'text-white/90' : 'text-[#7C3AED] dark:text-[#C4B5FD]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results Body */}
      {!submittedQuery ? (
        <div className="py-16 px-6 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#F3EFFA] dark:bg-[#281F3D] text-[#7C3AED] dark:text-[#C4B5FD] mx-auto flex items-center justify-center">
            <Search size={22} />
          </div>
          <p className="font-display text-sm font-bold text-zinc-900 dark:text-white">
            Search Real Kenpoly Society
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-xs mx-auto">
            Find students by name or username, campus posts, active 24h statuses, events, marketplace listings, Real Gist, and more.
          </p>
        </div>
      ) : loading ? (
        <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]" aria-label="Searching">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="px-4 py-3.5 flex items-center gap-3 animate-pulse">
              <div className="w-11 h-11 rounded-full bg-zinc-200 dark:bg-[#241D35] shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-40 rounded bg-zinc-200 dark:bg-[#241D35]" />
                <div className="h-2.5 w-2/3 rounded bg-zinc-200 dark:bg-[#241D35]" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="py-12 px-6 text-center space-y-3">
          <p className="text-xs font-semibold text-[#7C3AED] dark:text-[#C4B5FD]">{error}</p>
          <button
            type="button"
            onClick={() => void runSearch(query)}
            className="min-h-[40px] px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} />
            <span>Retry</span>
          </button>
        </div>
      ) : visibleCount === 0 ? (
        <div className="py-14 px-6 text-center space-y-2">
          <p className="text-sm font-bold text-zinc-900 dark:text-white">
            No results for &ldquo;{submittedQuery}&rdquo;
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Try a different name, username, caption keyword, or switch tabs.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#EDE9FE] dark:divide-[#2C2342]">
          {showUsers && results.users.length > 0 && (
            <div>
              <h2 className="px-4 py-2 bg-[#FAF8FF] dark:bg-[#1B152A] text-[11px] font-extrabold uppercase tracking-wider text-[#7C3AED] dark:text-[#C4B5FD]">
                Users ({results.users.length})
              </h2>
              <div className="divide-y divide-[#F3EEFF] dark:divide-[#261E38]">
                {results.users.map(renderUserRow)}
              </div>
            </div>
          )}

          {showPosts && results.posts.length > 0 && (
            <div>
              <h2 className="px-4 py-2 bg-[#FAF8FF] dark:bg-[#1B152A] text-[11px] font-extrabold uppercase tracking-wider text-[#7C3AED] dark:text-[#C4B5FD]">
                Posts ({results.posts.length})
              </h2>
              <div className="divide-y divide-[#F3EEFF] dark:divide-[#261E38]">
                {results.posts.map((post) => (
                  <button
                    key={post.id}
                    type="button"
                    onClick={() => onOpenPost(post.id)}
                    className="w-full px-4 py-3 flex items-start gap-3 text-left hover:bg-[#FAF8FF] dark:hover:bg-[#1E1633] transition-colors cursor-pointer"
                  >
                    <Avatar src={post.author.profilePhoto} alt={post.author.fullName} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                          {post.author.fullName}
                        </p>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                          · {formatRelativeTime(post.createdAt)}
                        </span>
                      </div>
                      <p className="text-[11px] font-semibold text-[#7C3AED] dark:text-[#C4B5FD] truncate">
                        @{post.author.nickname}
                      </p>
                      <p className="text-xs text-zinc-700 dark:text-zinc-200 line-clamp-2 mt-1 break-words">
                        {post.caption || (post.type === 'video' ? 'Video post' : 'Photo post')}
                      </p>
                    </div>
                    {post.type === 'photo' && post.mediaUrl && (
                      <img
                        src={post.mediaUrl}
                        alt="Post preview"
                        className="w-12 h-12 rounded-lg object-cover border border-zinc-200 dark:border-[#34294D] shrink-0"
                      />
                    )}
                    {post.type === 'video' && (
                      <span className="px-2 py-1 rounded-md bg-[#F3EFFA] dark:bg-[#281F3D] text-[#7C3AED] dark:text-[#C4B5FD] text-[10px] font-bold shrink-0">
                        Video
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {showStatuses && results.statuses.length > 0 && (
            <div>
              <h2 className="px-4 py-2 bg-[#FAF8FF] dark:bg-[#1B152A] text-[11px] font-extrabold uppercase tracking-wider text-[#7C3AED] dark:text-[#C4B5FD] inline-flex items-center gap-1.5 w-full">
                <Clock size={12} />
                <span>Statuses ({results.statuses.length})</span>
              </h2>
              <div className="divide-y divide-[#F3EEFF] dark:divide-[#261E38]">
                {results.statuses.map(renderStatusRow)}
              </div>
            </div>
          )}

          {showExplore && results.explore.length > 0 && (
            <div>
              <h2 className="px-4 py-2 bg-[#FAF8FF] dark:bg-[#1B152A] text-[11px] font-extrabold uppercase tracking-wider text-[#7C3AED] dark:text-[#C4B5FD]">
                Explore ({results.explore.length})
              </h2>
              <div className="divide-y divide-[#F3EEFF] dark:divide-[#261E38]">
                {results.explore.map(renderExploreRow)}
              </div>
            </div>
          )}
        </div>
      )}

      <MutualUnfollowMenu
        open={Boolean(mutualTarget)}
        nickname={mutualTarget?.nickname || ''}
        busy={Boolean(mutualTarget && followBusyMap[mutualTarget.id])}
        onCancel={() => setMutualTarget(null)}
        onConfirmUnfollow={() => {
          if (mutualTarget) void handleToggleFollowUser(mutualTarget);
        }}
      />
    </section>
  );
}
