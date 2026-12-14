import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Camera,
  Check,
  Edit3,
  Flame,
  MapPin,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  BOOST_PLANS,
  BORI_LOCATIONS,
  MARKETPLACE_CATEGORIES,
} from '../constants/kenpoly';
import type { BoostPlanId, MarketplaceItem, User, UserSummary } from '../types';
import { compressImageFiles, isAcceptableImageFile } from '../utils/imageCompress';
import { formatRelativeTime } from '../utils/time';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import {
  formatVideoDuration,
  inspectVideoFile,
  uploadFormDataWithProgress,
} from '../utils/videoUpload';
import { Avatar } from './Avatar';
import {
  FullscreenMediaModal,
  PostVideoPlayer,
  ProgressiveImage,
  SwipeablePhotoGallery,
} from './MediaViewer';

interface MarketplacePageProps {
  token: string;
  currentUser: User;
  initialItemId?: string | null;
  onBack: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenChat: (partner: UserSummary, marketItem?: MarketplaceItem) => void;
  onShareToast: (msg: string) => void;
}

type PriceRangeId = 'all' | 'under_5k' | '5k_20k' | '20k_50k' | 'over_50k';

const PRICE_RANGES: Array<{ id: PriceRangeId; label: string; min?: number; max?: number }> = [
  { id: 'all', label: 'All Prices' },
  { id: 'under_5k', label: 'Under ₦5,000', max: 5000 },
  { id: '5k_20k', label: '₦5,000 – ₦20,000', min: 5000, max: 20000 },
  { id: '20k_50k', label: '₦20,000 – ₦50,000', min: 20000, max: 50000 },
  { id: 'over_50k', label: 'Above ₦50,000', min: 50000 },
];

const MAX_MARKET_PHOTOS = 5;

function formatNaira(amount: number): string {
  return `₦${Math.round(amount).toLocaleString('en-NG')}`;
}

export function MarketplacePage({
  token,
  currentUser,
  initialItemId = null,
  onBack,
  onOpenProfile,
  onOpenChat,
  onShareToast,
}: MarketplacePageProps) {
  const [activeTab, setActiveTab] = useState<'browse' | 'mine'>('browse');
  const [items, setItems] = useState<MarketplaceItem[]>([]);
  const [myItems, setMyItems] = useState<MarketplaceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [browseError, setBrowseError] = useState('');
  const [loadingMyItems, setLoadingMyItems] = useState(false);
  const [myItemsError, setMyItemsError] = useState('');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [priceRange, setPriceRange] = useState<PriceRangeId>('all');

  // Detail View
  const [selectedItemId, setSelectedItemId] = useState<string | null>(initialItemId);
  const [detailItem, setDetailItem] = useState<MarketplaceItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);

  // Create Listing Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [priceInput, setPriceInput] = useState('');
  const [category, setCategory] = useState<string>(MARKETPLACE_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [locationInput, setLocationInput] = useState<string>(BORI_LOCATIONS[0]);
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoPreviewUrls, setPhotoPreviewUrls] = useState<string[]>([]);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const creatingRef = useRef(false);

  // Buy / Reserve & Offer Modals
  const [buyConfirmItem, setBuyConfirmItem] = useState<MarketplaceItem | null>(null);
  const [offerModalItem, setOfferModalItem] = useState<MarketplaceItem | null>(null);
  const [offerAmount, setOfferAmount] = useState('');
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderError, setOrderError] = useState('');

  // Seller Edit / Delete / Boost Modals
  const [editItem, setEditItem] = useState<MarketplaceItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editLoc, setEditLoc] = useState('');
  const [editError, setEditError] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<MarketplaceItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [boostTarget, setBoostTarget] = useState<MarketplaceItem | null>(null);
  const [boostPlan, setBoostPlan] = useState<BoostPlanId>('3_days');
  const [boostError, setBoostError] = useState('');
  const [boostBusy, setBoostBusy] = useState(false);

  useEffect(() => {
    setSelectedItemId(initialItemId);
  }, [initialItemId]);

  const activeRangeMeta = useMemo(
    () => PRICE_RANGES.find((r) => r.id === priceRange) ?? PRICE_RANGES[0],
    [priceRange],
  );

  const loadBrowseItems = useCallback(async () => {
    setLoading(true);
    setBrowseError('');
    try {
      const params = new URLSearchParams();
      params.set('limit', '10');
      params.set('offset', '0');
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (selectedCategory !== 'All') params.set('category', selectedCategory);
      if (typeof activeRangeMeta.min === 'number') params.set('minPrice', String(activeRangeMeta.min));
      if (typeof activeRangeMeta.max === 'number') params.set('maxPrice', String(activeRangeMeta.max));
      const res = await fetchWithTimeout(
        `/api/marketplace?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({ items: [] }));
      if (!res.ok) {
        setBrowseError('Could not load marketplace items. Tap to retry.');
        return;
      }
      setItems(Array.isArray(data.items) ? (data.items as MarketplaceItem[]) : []);
      setHasMore(Boolean(data.hasMore));
    } catch {
      setBrowseError('Could not load marketplace items. Tap to retry.');
    } finally {
      setLoading(false);
    }
  }, [token, searchQuery, selectedCategory, activeRangeMeta]);

  const loadMoreBrowseItems = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '10');
      params.set('offset', String(items.length));
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (selectedCategory !== 'All') params.set('category', selectedCategory);
      if (typeof activeRangeMeta.min === 'number') params.set('minPrice', String(activeRangeMeta.min));
      if (typeof activeRangeMeta.max === 'number') params.set('maxPrice', String(activeRangeMeta.max));
      const res = await fetchWithTimeout(
        `/api/marketplace?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({ items: [] }));
      if (!res.ok) {
        onShareToast('Could not load more items. Tap to retry.');
        return;
      }
      const incoming = Array.isArray(data.items) ? (data.items as MarketplaceItem[]) : [];
      setItems((prev) => {
        const seen = new Set(prev.map((it) => it.id));
        const merged = [...prev];
        for (const it of incoming) {
          if (!seen.has(it.id)) {
            seen.add(it.id);
            merged.push(it);
          }
        }
        return merged;
      });
      setHasMore(Boolean(data.hasMore));
    } catch {
      onShareToast('Could not load more items. Tap to retry.');
    } finally {
      setLoadingMore(false);
    }
  }, [
    loadingMore,
    hasMore,
    items.length,
    searchQuery,
    selectedCategory,
    activeRangeMeta,
    token,
    onShareToast,
  ]);

  const loadMyListings = useCallback(async () => {
    setLoadingMyItems(true);
    setMyItemsError('');
    try {
      const res = await fetchWithTimeout(
        '/api/marketplace?mine=1&limit=25',
        {
          headers: { Authorization: `Bearer ${token}` },
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({ items: [] }));
      if (!res.ok) {
        setMyItemsError('Could not load your listings. Tap to retry.');
        return;
      }
      setMyItems(Array.isArray(data.items) ? (data.items as MarketplaceItem[]) : []);
    } catch {
      setMyItemsError('Could not load your listings. Tap to retry.');
    } finally {
      setLoadingMyItems(false);
    }
  }, [token]);

  const loadDetailItem = useCallback(
    async (itemId: string) => {
      setLoadingDetail(true);
      setDetailError('');
      try {
        const res = await fetchWithTimeout(
          `/api/marketplace/${encodeURIComponent(itemId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.item) {
          setDetailItem(null);
          setDetailError(
            typeof data.error === 'string'
              ? `${data.error} Tap to retry.`
              : 'Marketplace item not found. Tap to retry.',
          );
          return;
        }
        setDetailItem(data.item as MarketplaceItem);
      } catch {
        setDetailError('Could not load item. Tap to retry.');
      } finally {
        setLoadingDetail(false);
      }
    },
    [token],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadBrowseItems();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadBrowseItems]);

  useEffect(() => {
    if (activeTab === 'mine') {
      loadMyListings();
    }
  }, [activeTab, loadMyListings]);

  useEffect(() => {
    if (selectedItemId) {
      loadDetailItem(selectedItemId);
    } else {
      setDetailItem(null);
    }
  }, [selectedItemId, loadDetailItem]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      photoPreviewUrls.forEach((u) => URL.revokeObjectURL(u));
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [photoPreviewUrls, videoPreviewUrl]);

  function resetCreateModal() {
    photoPreviewUrls.forEach((u) => URL.revokeObjectURL(u));
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setPhotoFiles([]);
    setPhotoPreviewUrls([]);
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoDurationSeconds(null);
    setUploadProgress(null);
    setTitle('');
    setPriceInput('');
    setCategory(MARKETPLACE_CATEGORIES[0]);
    setDescription('');
    setLocationInput(BORI_LOCATIONS[0]);
    setCreateError('');
  }

  function handleSelectPhotos(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setCreateError('');

    if (videoFile) {
      setCreateError('Either 1-5 Photos OR 1 Video, not both');
      return;
    }

    if (photoFiles.length + picked.length > MAX_MARKET_PHOTOS) {
      setCreateError('You can only pick up to 5 photos');
      return;
    }

    for (const f of picked) {
      if (!isAcceptableImageFile(f)) {
        setCreateError('Please choose valid photo files only.');
        return;
      }
      if (f.size > 5 * 1024 * 1024) {
        setCreateError('Each photo must be under 5 MB.');
        return;
      }
    }

    const newUrls = picked.map((f) => URL.createObjectURL(f));
    setPhotoFiles((prev) => [...prev, ...picked]);
    setPhotoPreviewUrls((prev) => [...prev, ...newUrls]);
  }

  function removePhotoAt(idx: number) {
    const removed = photoPreviewUrls[idx];
    if (removed) URL.revokeObjectURL(removed);
    setPhotoFiles((prev) => prev.filter((_, i) => i !== idx));
    setPhotoPreviewUrls((prev) => prev.filter((_, i) => i !== idx));
    setCreateError('');
  }

  async function handleSelectVideo(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setCreateError('');

    if (photoFiles.length > 0) {
      setCreateError('Either 1-5 Photos OR 1 Video, not both');
      return;
    }

    if (picked.length > 1 || videoFile) {
      setCreateError('Only 1 video allowed');
      return;
    }

    const file = picked[0];
    const check = await inspectVideoFile(file);
    if (check.ok === false) {
      setCreateError(check.error);
      return;
    }

    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(file);
    setVideoPreviewUrl(check.objectUrl);
    setVideoDurationSeconds(check.durationSeconds);
  }

  function removeVideo() {
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoDurationSeconds(null);
    setCreateError('');
  }

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    if (creating) return;
    setCreateError('');

    if (photoFiles.length === 0 && !videoFile) {
      setCreateError('Add at least 1 photo or 1 video to post market');
      return;
    }
    if (photoFiles.length > 0 && videoFile) {
      setCreateError('Either 1-5 Photos OR 1 Video, not both');
      return;
    }
    if (photoFiles.length > MAX_MARKET_PHOTOS) {
      setCreateError('You can only pick up to 5 photos');
      return;
    }

    const priceNum = Number(priceInput.replace(/,/g, '').trim());
    if (!title.trim() || title.trim().length < 2) {
      setCreateError('Please enter a real item title.');
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setCreateError('Please enter a real price in Naira (₦).');
      return;
    }
    if (!description.trim() || description.trim().length < 3) {
      setCreateError('Please describe the item clearly.');
      return;
    }
    if (!locationInput.trim() || locationInput.trim().length < 2) {
      setCreateError('Please enter a Bori meeting location.');
      return;
    }

    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setUploadProgress(0);
    try {
      const formData = new FormData();
      formData.append('title', title.trim());
      formData.append('priceNgn', String(Math.round(priceNum)));
      formData.append('category', category);
      formData.append('description', description.trim());
      formData.append('location', locationInput.trim());

      if (videoFile) {
        formData.append('media', videoFile);
        if (videoDurationSeconds !== null) {
          formData.append('videoDurationSeconds', String(videoDurationSeconds));
        }
      } else {
        const compressed = await compressImageFiles(photoFiles, {
          maxDimension: 1080,
          maxBytes: 480 * 1024,
        });
        for (const pf of compressed) {
          formData.append('media', pf);
        }
      }

      const { ok, data } = await uploadFormDataWithProgress<{
        item?: MarketplaceItem;
        error?: string;
      }>({
        url: '/api/marketplace',
        token,
        formData,
        onProgress: (pct) => setUploadProgress(pct),
      });

      if (!ok || !data.item) {
        setCreateError(typeof data.error === 'string' ? data.error : 'Could not post market.');
        return;
      }

      const created = data.item;
      setItems((prev) => [created, ...prev]);
      setMyItems((prev) => [created, ...prev]);
      resetCreateModal();
      setCreateOpen(false);
      setSelectedItemId(created.id);
      onShareToast('Market posted!');
    } catch {
      setCreateError('Network error posting item.');
    } finally {
      creatingRef.current = false;
      setCreating(false);
      setUploadProgress(null);
    }
  }

  async function handleSendOrder(
    item: MarketplaceItem,
    orderType: 'buy' | 'offer',
    offerPriceValue?: number,
  ) {
    if (orderBusy) return;
    setOrderError('');

    if (orderType === 'offer') {
      const parsed = Number(offerPriceValue);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setOrderError('Enter a valid offer price in Naira (₦).');
        return;
      }
    }

    setOrderBusy(true);
    try {
      const res = await fetchWithTimeout(`/api/marketplace/${encodeURIComponent(item.id)}/order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orderType,
          offerPrice: orderType === 'offer' ? Math.round(Number(offerPriceValue)) : item.priceNgn,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOrderError(typeof data.error === 'string' ? data.error : 'Could not send request.');
        return;
      }
      if (data.item) {
        const updated = data.item as MarketplaceItem;
        setDetailItem(updated);
        setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      }
      setBuyConfirmItem(null);
      setOfferModalItem(null);
      setOfferAmount('');
      onShareToast(
        orderType === 'buy'
          ? 'Buy request sent to seller in Chat & Notifications!'
          : 'Offer sent to seller in Chat & Notifications!',
      );
    } catch {
      setOrderError('Network error sending request.');
    } finally {
      setOrderBusy(false);
    }
  }

  async function handleRespondToOrder(orderId: string, action: 'accept' | 'reject') {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      const res = await fetchWithTimeout(`/api/marketplace/orders/${encodeURIComponent(orderId)}/respond`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Action failed.');
        return;
      }
      if (data.item) {
        const updated = data.item as MarketplaceItem;
        setDetailItem(updated);
        setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
        setMyItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      }
      onShareToast(
        action === 'accept'
          ? 'Accepted! Item is now Reserved for buyer.'
          : 'Declined. Item remains available.',
      );
    } finally {
      setOrderBusy(false);
    }
  }

  async function handleMarkSold(item: MarketplaceItem) {
    try {
      const res = await fetchWithTimeout(`/api/marketplace/${encodeURIComponent(item.id)}/sold`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item) {
        onShareToast(typeof data.error === 'string' ? data.error : 'Could not update item.');
        return;
      }
      const updated = data.item as MarketplaceItem;
      if (detailItem?.id === updated.id) setDetailItem(updated);
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setMyItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      onShareToast('Marked as SOLD.');
    } catch {
      onShareToast('Network error.');
    }
  }

  function openEditModal(item: MarketplaceItem) {
    setEditItem(item);
    setEditTitle(item.title);
    setEditPrice(String(item.priceNgn));
    setEditDesc(item.description);
    setEditLoc(item.location);
    setEditError('');
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editItem || editBusy) return;
    setEditError('');
    const parsedPrice = Number(editPrice.replace(/,/g, '').trim());
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setEditError('Enter a valid price in Naira (₦).');
      return;
    }
    if (editDesc.trim().length < 3) {
      setEditError('Description must be at least 3 characters.');
      return;
    }
    setEditBusy(true);
    try {
      const res = await fetchWithTimeout(`/api/marketplace/${encodeURIComponent(editItem.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: editTitle.trim(),
          priceNgn: Math.round(parsedPrice),
          description: editDesc.trim(),
          location: editLoc.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item) {
        setEditError(typeof data.error === 'string' ? data.error : 'Could not update listing.');
        return;
      }
      const updated = data.item as MarketplaceItem;
      if (detailItem?.id === updated.id) setDetailItem(updated);
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setMyItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setEditItem(null);
      onShareToast('Listing updated.');
    } catch {
      setEditError('Network error.');
    } finally {
      setEditBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetchWithTimeout(`/api/marketplace/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        onShareToast('Could not delete listing.');
        return;
      }
      const removedId = deleteTarget.id;
      setItems((prev) => prev.filter((it) => it.id !== removedId));
      setMyItems((prev) => prev.filter((it) => it.id !== removedId));
      if (selectedItemId === removedId) {
        setSelectedItemId(null);
        setDetailItem(null);
      }
      setDeleteTarget(null);
      onShareToast('Listing deleted.');
    } finally {
      setDeleting(false);
    }
  }

  function openBoostModal(item: MarketplaceItem) {
    setBoostTarget(item);
    setBoostPlan('3_days');
    setBoostError('');
  }

  async function handleSendBoostRequest(e: FormEvent) {
    e.preventDefault();
    if (!boostTarget || boostBusy) return;
    setBoostBusy(true);
    setBoostError('');

    try {
      const res = await fetchWithTimeout(`/api/marketplace/${encodeURIComponent(boostTarget.id)}/boost-request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ plan: boostPlan }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBoostError(
          typeof data.error === 'string' ? data.error : 'Could not send boost request.',
        );
        return;
      }

      const updatedItem = data.item as MarketplaceItem | undefined;
      if (updatedItem) {
        if (detailItem?.id === updatedItem.id) setDetailItem(updatedItem);
        setItems((prev) => prev.map((it) => (it.id === updatedItem.id ? updatedItem : it)));
        setMyItems((prev) => prev.map((it) => (it.id === updatedItem.id ? updatedItem : it)));
      }

      const ownerUser = data.owner as UserSummary | undefined;
      const targetForChat = updatedItem ?? boostTarget;
      setBoostTarget(null);

      if (ownerUser && ownerUser.id !== currentUser.id) {
        onShareToast('Opening chat with Owner...');
        onOpenChat(ownerUser, targetForChat);
      } else {
        onShareToast('Boost request created. Approve in Owner Dashboard.');
      }
    } catch {
      setBoostError('Network error sending boost request.');
    } finally {
      setBoostBusy(false);
    }
  }

  // =========================================================================
  // RENDER: ITEM DETAIL VIEW
  // =========================================================================
  if (selectedItemId) {
    const item = detailItem;
    const isSeller = item?.sellerId === currentUser.id;
    const isBuyerReserved = item?.status === 'reserved' && item?.reservedForUserId === currentUser.id;

    return (
      <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342]">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (initialItemId) {
                  onBack();
                } else {
                  setSelectedItemId(null);
                  setDetailItem(null);
                }
              }}
              aria-label="Back"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
            >
              <ArrowLeft size={20} />
            </button>
            <h1 className="font-display text-base font-bold text-[#111111] dark:text-white truncate">
              Market Details
            </h1>
          </div>

          {initialItemId && (
            <button
              type="button"
              onClick={() => setSelectedItemId(null)}
              className="min-h-[38px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
            >
              All Markets
            </button>
          )}
        </div>

        {/* Bold No Scam Zone Banner */}
        <div className="px-4 py-2.5 bg-[#6D28D9] text-white text-xs font-bold leading-snug flex items-start gap-2">
          <ShieldAlert size={16} className="shrink-0 mt-0.5" />
          <span>
            NO SCAM ZONE - Post Real Markets Only. Post Real Photo, Real Price. No Fake Items. Pay Only When You See Item.
          </span>
        </div>

        {loadingDetail ? (
          <div aria-label="Loading item" className="p-4 space-y-4">
            <div className="h-64 w-full rounded-2xl bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            <div className="h-6 w-2/3 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            <div className="h-5 w-32 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
            <div className="flex items-center gap-3 pt-2">
              <div className="w-11 h-11 rounded-full bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-36 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                <div className="h-2.5 w-24 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
              </div>
            </div>
          </div>
        ) : detailError || !item ? (
          <div className="py-12 px-5 text-center space-y-3">
            <p className="text-sm font-semibold text-red-600">
              {detailError || 'Item unavailable. Tap to retry.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              {selectedItemId && (
                <button
                  type="button"
                  onClick={() => void loadDetailItem(selectedItemId)}
                  className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] text-white text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={14} />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedItemId(null)}
                className="min-h-[44px] px-5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-[#111111] dark:text-white text-sm font-semibold cursor-pointer"
              >
                Back to Marketplace
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#F3EEFF] dark:divide-[#2C2342]">
            {/* Media Carousel / Video */}
            <div className="relative bg-[#FAF8FF] dark:bg-[#0D0B14]">
              {item.mediaType === 'video' && item.mediaUrls[0] ? (
                <PostVideoPlayer src={item.mediaUrls[0]} />
              ) : (
                <SwipeablePhotoGallery
                  images={item.mediaUrls}
                  altPrefix={item.title}
                  onOpenFullscreen={(idx) => {
                    setViewerImages(item.mediaUrls);
                    setViewerIndex(idx);
                  }}
                />
              )}
            </div>

            {/* Price, Status & Details */}
            <div className="p-4 space-y-3">
              <div className="flex items-center flex-wrap gap-2">
                {item.isSponsored && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#6D28D9] text-white text-[11px] font-bold">
                    <Sparkles size={12} />
                    <span>Sponsored{item.boostEndsLabel ? ` · ${item.boostEndsLabel}` : ''}</span>
                  </span>
                )}
                {item.status === 'sold' ? (
                  <span className="px-2.5 py-1 rounded-md bg-red-600 text-white text-[11px] font-bold">
                    SOLD
                  </span>
                ) : item.status === 'reserved' ? (
                  <span className="px-2.5 py-1 rounded-md bg-[#4C1D95] text-white text-[11px] font-bold">
                    Reserved
                  </span>
                ) : null}
                <span className="text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                  {item.category}
                </span>
              </div>

              <div>
                <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white leading-snug">
                  {item.title}
                </h2>
                <p className="mt-1 text-2xl font-extrabold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums">
                  {formatNaira(item.priceNgn)}
                </p>
              </div>

              <div className="flex items-center gap-2 text-xs text-[#4B4458] dark:text-[#B8AECB]">
                <MapPin size={15} className="text-[#6D28D9] dark:text-[#C4B5FD] shrink-0" />
                <span className="font-semibold text-[#111111] dark:text-white">{item.location}</span>
                <span aria-hidden="true">·</span>
                <time>{formatRelativeTime(item.createdAt)}</time>
              </div>

              <p className="text-sm text-[#111111] dark:text-white whitespace-pre-wrap leading-relaxed pt-1">
                {item.description}
              </p>

              {/* Pay On Delivery Safety Notice */}
              <div className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] leading-relaxed">
                Pay only when you see item. Meet in Bori - Bori Market / Kenpoly Gate. Do NOT pay before you see item.
              </div>
            </div>

            {/* Seller Info Row */}
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Avatar
                  src={item.seller.profilePhoto}
                  alt={item.seller.fullName}
                  size="md"
                  onClick={() => onOpenProfile(item.seller.id)}
                />
                <button
                  type="button"
                  onClick={() => onOpenProfile(item.seller.id)}
                  className="min-w-0 text-left cursor-pointer"
                >
                  <p className="text-sm font-bold text-[#111111] dark:text-white hover:underline truncate">
                    {item.seller.fullName}
                  </p>
                  <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] truncate">
                    @{item.seller.nickname} · {item.seller.department} - {item.seller.level}
                  </p>
                </button>
              </div>

              <button
                type="button"
                onClick={() => onOpenProfile(item.seller.id)}
                className="min-h-[38px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] shrink-0 cursor-pointer"
              >
                View Profile
              </button>
            </div>

            {/* Buyer Actions OR Seller Controls */}
            {!isSeller ? (
              <div className="p-4 space-y-3">
                {item.status === 'sold' ? (
                  <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3.5 text-center text-xs font-bold text-red-700 dark:text-red-300">
                    This item is SOLD. Buying is closed.
                  </div>
                ) : item.status === 'reserved' ? (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] border border-[#C4B5FD] dark:border-[#3E2F63] p-3.5 text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD]">
                      {isBuyerReserved
                        ? 'Reserved for you! Chat with seller to meet in Bori and pay only when you inspect the item.'
                        : 'Reserved for another buyer right now. You cannot buy until it becomes available.'}
                    </div>
                    {isBuyerReserved && (
                      <button
                        type="button"
                        onClick={() => onOpenChat(item.seller, item)}
                        className="w-full min-h-[46px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <MessageCircle size={18} />
                        <span>CHAT SELLER</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenChat(item.seller, item)}
                      className="min-h-[46px] rounded-xl border border-[#6D28D9] text-[#6D28D9] dark:text-[#C4B5FD] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <MessageCircle size={17} />
                      <span>CHAT</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setOrderError('');
                        setBuyConfirmItem(item);
                      }}
                      className="min-h-[46px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <BadgeCheck size={17} />
                      <span>BUY / RESERVE</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setOrderError('');
                        setOfferAmount('');
                        setOfferModalItem(item);
                      }}
                      className="min-h-[46px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Tag size={17} />
                      <span>MAKE OFFER</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 space-y-3 bg-[#FAF8FF] dark:bg-[#1B1529]">
                <p className="text-xs font-bold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD]">
                  Seller Controls
                </p>

                {item.latestBoostStatus === 'pending' && !item.isSponsored && (
                  <div className="rounded-xl border border-[#C4B5FD] dark:border-[#3E2F63] bg-white dark:bg-[#161221] px-3.5 py-2.5 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                    Boost request pending Owner approval.
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    className="min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#111111] dark:text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 size={15} />
                    <span>Edit Market</span>
                  </button>

                  {item.status !== 'sold' ? (
                    <button
                      type="button"
                      onClick={() => handleMarkSold(item)}
                      className="min-h-[44px] rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Check size={15} />
                      <span>Mark as Sold</span>
                    </button>
                  ) : (
                    <div className="min-h-[44px] rounded-xl bg-red-600/10 text-red-600 text-xs font-bold inline-flex items-center justify-center">
                      Marked SOLD
                    </div>
                  )}

                  {item.status !== 'sold' && (
                    <button
                      type="button"
                      onClick={() => openBoostModal(item)}
                      className="min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Flame size={15} />
                      <span>Boost My Market</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setDeleteTarget(item)}
                    className="min-h-[44px] rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] text-red-600 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 size={15} />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            )}

            {/* Orders & Offers Activity List */}
            {item.orders && item.orders.length > 0 && (
              <div className="p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#111111] dark:text-white">
                  {isSeller ? 'Buyer Orders & Offers' : 'Your Orders & Offers'}
                </h3>
                <div className="space-y-2">
                  {item.orders.map((order) => (
                    <div
                      key={order.id}
                      className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            src={order.buyer.profilePhoto}
                            alt={order.buyer.fullName}
                            size="sm"
                            onClick={() => onOpenProfile(order.buyer.id)}
                          />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => onOpenProfile(order.buyer.id)}
                              className="text-left text-xs font-bold text-[#111111] dark:text-white hover:underline truncate block cursor-pointer"
                            >
                              {order.buyer.fullName} (@{order.buyer.nickname})
                            </button>
                            <p className="text-xs font-semibold text-[#6D28D9] dark:text-[#C4B5FD]">
                              {order.orderType === 'offer'
                                ? `Offer: ${formatNaira(order.offerPrice)}`
                                : `Buy Request: ${formatNaira(order.offerPrice)}`}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-bold uppercase shrink-0 ${
                            order.status === 'accepted'
                              ? 'text-[#6D28D9] dark:text-[#C4B5FD]'
                              : order.status === 'rejected'
                                ? 'text-red-600'
                                : 'text-[#4B4458] dark:text-[#B8AECB]'
                          }`}
                        >
                          {order.status}
                        </span>
                      </div>

                      {isSeller && order.status === 'pending' && item.status !== 'sold' && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={orderBusy}
                            onClick={() => handleRespondToOrder(order.id, 'accept')}
                            className="flex-1 min-h-[38px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold cursor-pointer"
                          >
                            Accept & Reserve
                          </button>
                          <button
                            type="button"
                            disabled={orderBusy}
                            onClick={() => handleRespondToOrder(order.id, 'reject')}
                            className="flex-1 min-h-[38px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-red-600 text-xs font-bold cursor-pointer"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenChat(order.buyer, item)}
                            className="min-h-[38px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold cursor-pointer"
                          >
                            Chat
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Buy / Reserve Safety Modal */}
        {buyConfirmItem && (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !orderBusy && setBuyConfirmItem(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl"
            >
              <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Buy / Reserve {buyConfirmItem.title}
              </h3>
              <p className="text-xl font-extrabold text-[#6D28D9] dark:text-[#C4B5FD]">
                {formatNaira(buyConfirmItem.priceNgn)}
              </p>
              <div className="rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#34294D] p-3.5 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] leading-relaxed">
                Pay only when you see item. Meet in Bori - Bori Market / Kenpoly Gate. Do NOT pay before you see item.
              </div>
              {orderError && (
                <p role="alert" className="text-xs font-semibold text-red-600">
                  {orderError}
                </p>
              )}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setBuyConfirmItem(null)}
                  disabled={orderBusy}
                  className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={orderBusy}
                  onClick={() => handleSendOrder(buyConfirmItem, 'buy')}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
                >
                  {orderBusy ? 'Sending...' : 'Confirm Order'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Make Offer Modal */}
        {offerModalItem && (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !orderBusy && setOfferModalItem(null)}
          >
            <form
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                handleSendOrder(offerModalItem, 'offer', Number(offerAmount.replace(/,/g, '')));
              }}
              className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl"
            >
              <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Make an Offer
              </h3>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                Listed price: {formatNaira(offerModalItem.priceNgn)}. Enter your offer price in Naira (₦):
              </p>
              <input
                type="number"
                min={1}
                required
                value={offerAmount}
                onChange={(e) => {
                  setOfferAmount(e.target.value);
                  setOrderError('');
                }}
                placeholder="e.g. 4000"
                className="w-full min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 text-base font-bold text-[#111111] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
              />
              <div className="rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] border border-[#DDD6FE] dark:border-[#34294D] p-3 text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD]">
                Pay only when you see item. Meet in Bori - Bori Market / Kenpoly Gate. Do NOT pay before you see item.
              </div>
              {orderError && (
                <p role="alert" className="text-xs font-semibold text-red-600">
                  {orderError}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOfferModalItem(null)}
                  disabled={orderBusy}
                  className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={orderBusy}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
                >
                  {orderBusy ? 'Sending...' : 'Send Offer'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Shared Modals for Edit / Delete / Boost + Fullscreen Image */}
        {renderSellerModals()}

        <FullscreenMediaModal
          images={viewerImages}
          initialIndex={viewerIndex}
          onClose={() => setViewerImages(null)}
        />
      </section>
    );
  }

  function renderSellerModals() {
    return (
      <>
        {/* Edit Market Modal */}
        {editItem && (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !editBusy && setEditItem(null)}
          >
            <form
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSaveEdit}
              className="w-full max-w-md bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-3.5 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                  Edit Listing
                </h3>
                <button
                  type="button"
                  onClick={() => setEditItem(null)}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#4B4458] cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {editError && (
                <p role="alert" className="text-xs font-semibold text-red-600">
                  {editError}
                </p>
              )}

              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Price in Naira (₦)
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={editPrice}
                  onChange={(e) => setEditPrice(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base font-bold text-[#111111] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Location in Bori
                </label>
                <input
                  type="text"
                  required
                  value={editLoc}
                  onChange={(e) => setEditLoc(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  required
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 text-base text-[#111111] dark:text-white"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditItem(null)}
                  className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editBusy}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-sm font-bold cursor-pointer"
                >
                  {editBusy ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Delete Confirm Modal */}
        {deleteTarget && (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !deleting && setDeleteTarget(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-6 space-y-4 shadow-xl"
            >
              <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Delete Market Listing?
              </h3>
              <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
                "{deleteTarget.title}" will be permanently removed from Marketplace.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  disabled={deleting}
                  className="flex-1 min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] text-sm font-semibold text-[#111111] dark:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold cursor-pointer"
                >
                  {deleting ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Boost My Market Modal */}
        {boostTarget && (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => !boostBusy && setBoostTarget(null)}
          >
            <form
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSendBoostRequest}
              className="w-full max-w-md bg-white dark:bg-[#161221] rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center">
                    <Flame size={19} />
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                    Boost My Market
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setBoostTarget(null)}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#4B4458] cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <p className="text-xs font-semibold text-[#4C1D95] dark:text-[#C4B5FD] bg-[#F5F2FB] dark:bg-[#1B1529] border border-zinc-200 dark:border-[#34294D] rounded-xl p-3.5 leading-relaxed">
                Your market will show as Sponsored at top of Marketplace + Home + Explore once approved by the Owner in chat.
              </p>

              {/* Plans */}
              <div className="space-y-2">
                {(['3_days', '7_days'] as const).map((planKey) => {
                  const selected = boostPlan === planKey;
                  const label =
                    planKey === '3_days'
                      ? 'Boost for 3 Days = N1,000'
                      : 'Boost for 7 Days = N3,000';
                  return (
                    <button
                      key={planKey}
                      type="button"
                      onClick={() => setBoostPlan(planKey)}
                      className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#4C1D95] bg-[#F5F2FB] dark:bg-[#231B36]'
                          : 'border-zinc-200 dark:border-[#2C2342] bg-white dark:bg-[#161221]'
                      }`}
                    >
                      <span className="text-sm font-bold text-[#111111] dark:text-white">
                        {label}
                      </span>
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                          selected ? 'border-[#4C1D95] bg-[#4C1D95] text-white' : 'border-zinc-300'
                        }`}
                      >
                        {selected && <Check size={12} />}
                      </span>
                    </button>
                  );
                })}
              </div>

              {boostError && (
                <p role="alert" className="text-xs font-semibold text-red-600">
                  {boostError}
                </p>
              )}

              <button
                type="submit"
                disabled={boostBusy}
                className="w-full min-h-[46px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <MessageCircle size={17} />
                <span>{boostBusy ? 'Opening Chat...' : 'Chat Owner to Boost'}</span>
              </button>
            </form>
          </div>
        )}
      </>
    );
  }

  // =========================================================================
  // RENDER: MARKETPLACE HOME / MY LISTINGS
  // =========================================================================
  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Explore"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
              Marketplace
            </h1>
            <p className="text-[11px] font-semibold text-[#6D28D9] dark:text-[#C4B5FD] truncate">
              Kenpoly Bori Student Market
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            resetCreateModal();
            setCreateOpen(true);
          }}
          className="min-h-[42px] px-3.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <Plus size={16} />
          <span>Post Market</span>
        </button>
      </div>

      {/* BOLD NO SCAM ZONE BANNER */}
      <div className="px-4 py-3 bg-[#6D28D9] text-white text-xs font-bold leading-snug flex items-start gap-2.5">
        <ShieldAlert size={18} className="shrink-0 mt-0.5" />
        <span>
          NO SCAM ZONE - Post Real Markets Only. Post Real Photo, Real Price. No Fake Items. Pay Only When You See Item.
        </span>
      </div>

      {/* Tabs: Browse Markets vs My Listings */}
      <div className="grid grid-cols-2 border-b border-[#EDE9FE] dark:border-[#2C2342]">
        <button
          type="button"
          onClick={() => setActiveTab('browse')}
          className={`min-h-[46px] text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            activeTab === 'browse'
              ? 'border-[#6D28D9] text-[#6D28D9] dark:text-[#C4B5FD] bg-[#FAF8FF] dark:bg-[#1B1529]'
              : 'border-transparent text-[#4B4458] dark:text-[#B8AECB]'
          }`}
        >
          Browse Markets
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('mine')}
          className={`min-h-[46px] text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            activeTab === 'mine'
              ? 'border-[#6D28D9] text-[#6D28D9] dark:text-[#C4B5FD] bg-[#FAF8FF] dark:bg-[#1B1529]'
              : 'border-transparent text-[#4B4458] dark:text-[#B8AECB]'
          }`}
        >
          My Listings
        </button>
      </div>

      {activeTab === 'browse' ? (
        <div className="p-4 space-y-4">
          {/* Item-Only Search Bar */}
          <div className="relative">
            <Search
              size={18}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5B21B6] dark:text-[#C4B5FD] pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search items to buy (e.g. Shoe, Laptop, Hostel)..."
              aria-label="Search marketplace items"
              className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] pl-10 pr-10 py-2 text-base text-[#111111] dark:text-white placeholder:text-[#6B5F7A] dark:placeholder:text-[#9D92B3] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#5B21B6] cursor-pointer"
              >
                <X size={16} />
              </button>
            )}
          </div>

          {/* Category Filter + Price Filter */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {['All', ...MARKETPLACE_CATEGORIES].map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#6D28D9] text-white'
                        : 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {PRICE_RANGES.map((range) => {
                const active = priceRange === range.id;
                return (
                  <button
                    key={range.id}
                    type="button"
                    onClick={() => setPriceRange(range.id)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 border cursor-pointer ${
                      active
                        ? 'border-[#6D28D9] bg-[#EDE9FE] dark:bg-[#2A1D47] text-[#5B21B6] dark:text-white'
                        : 'border-[#EDE9FE] dark:border-[#2C2342] text-[#4B4458] dark:text-[#B8AECB]'
                    }`}
                  >
                    {range.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2-Column Market Grid */}
          {loading ? (
            <div aria-label="Loading marketplace items" className="grid grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((card) => (
                <div
                  key={card}
                  className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#1B1529] overflow-hidden"
                >
                  <div className="h-36 sm:h-44 bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  <div className="p-3 space-y-2">
                    <div className="h-3.5 w-4/5 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-4 w-1/2 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-2.5 w-2/3 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : browseError && items.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-3 rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529]">
              <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">
                {browseError}
              </p>
              <button
                type="button"
                onClick={() => void loadBrowseItems()}
                className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-3 rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529]">
              <ShoppingBag size={32} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
              <p className="text-sm font-bold text-[#111111] dark:text-white">
                {searchQuery.trim()
                  ? `No items found matching "${searchQuery.trim()}".`
                  : 'No items posted yet.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  resetCreateModal();
                  setCreateOpen(true);
                }}
                className="min-h-[42px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={15} />
                <span>Post First Market</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {browseError && (
                <div className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">{browseError}</p>
                  <button
                    type="button"
                    onClick={() => void loadBrowseItems()}
                    className="min-h-[34px] px-3 rounded-lg bg-[#6D28D9] text-white text-xs font-bold shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
              {items.map((item) => (
                <div
                  key={item.id}
                  onClick={() => setSelectedItemId(item.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedItemId(item.id);
                    }
                  }}
                  className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#1B1529] overflow-hidden flex flex-col cursor-pointer hover:border-[#6D28D9] transition-colors"
                >
                  {/* Thumbnail Cover */}
                  <div className="relative h-36 sm:h-44 bg-[#FAF8FF] dark:bg-[#100D1A]">
                    {item.mediaType === 'video' && item.mediaUrls[0] ? (
                      <div
                        className="w-full h-full"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedItemId(item.id);
                        }}
                      >
                        <PostVideoPlayer src={item.mediaUrls[0]} compact />
                      </div>
                    ) : item.mediaUrls[0] ? (
                      <ProgressiveImage
                        src={item.mediaUrls[0]}
                        alt={item.title}
                        containerClassName="w-full h-full"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#6D28D9] dark:text-[#C4B5FD]">
                        <ShoppingBag size={28} />
                      </div>
                    )}

                    {/* Top-Left Status / Sponsored Badge */}
                    <div className="absolute top-2 left-2 flex flex-col gap-1 pointer-events-none z-20">
                      {item.isSponsored && (
                        <span className="px-2 py-0.5 rounded bg-[#6D28D9] text-white text-[10px] font-bold shadow-xs">
                          Sponsored
                        </span>
                      )}
                      {item.status === 'sold' ? (
                        <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold shadow-xs">
                          SOLD
                        </span>
                      ) : item.status === 'reserved' ? (
                        <span className="px-2 py-0.5 rounded bg-[#4C1D95] text-white text-[10px] font-bold shadow-xs">
                          Reserved
                        </span>
                      ) : null}
                    </div>

                    {item.mediaType === 'photo' && item.mediaUrls.length > 1 && (
                      <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-bold tabular-nums">
                        1/{item.mediaUrls.length}
                      </span>
                    )}
                  </div>

                  {/* Card Details */}
                  <div className="p-2.5 sm:p-3 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <h3 className="text-xs sm:text-sm font-bold text-[#111111] dark:text-white line-clamp-2 leading-snug">
                        {item.title}
                      </h3>
                      <p className="mt-1 text-sm sm:text-base font-extrabold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums">
                        {formatNaira(item.priceNgn)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate flex items-center gap-1">
                        <MapPin size={11} className="shrink-0 text-[#6D28D9] dark:text-[#C4B5FD]" />
                        <span className="truncate">{item.location}</span>
                      </p>
                    </div>

                    {/* Seller Footer */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenProfile(item.seller.id);
                      }}
                      className="pt-2 border-t border-[#F3EEFF] dark:border-[#2C2342] flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
                    >
                      <Avatar
                        src={item.seller.profilePhoto}
                        alt={item.seller.fullName}
                        size="xs"
                      />
                      <span className="text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] truncate hover:underline">
                        @{item.seller.nickname}
                      </span>
                    </button>
                  </div>
                </div>
              ))}
              </div>
              {hasMore && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    onClick={() => void loadMoreBrowseItems()}
                    disabled={loadingMore}
                    className="min-h-[44px] px-6 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] disabled:opacity-60 cursor-pointer"
                  >
                    {loadingMore ? 'Loading more...' : 'Load more items'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* MY LISTINGS TAB */
        <div className="p-4 space-y-3">
          {loadingMyItems ? (
            <div aria-label="Loading your listings" className="space-y-3">
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 flex items-center gap-3"
                >
                  <div className="w-16 h-16 rounded-xl bg-zinc-200 dark:bg-[#241D35] animate-pulse shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-2/3 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-4 w-24 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                    <div className="h-2.5 w-1/2 rounded-md bg-zinc-200 dark:bg-[#241D35] animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : myItemsError && myItems.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-3 rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529]">
              <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">
                {myItemsError}
              </p>
              <button
                type="button"
                onClick={() => void loadMyListings()}
                className="min-h-[44px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={14} />
                <span>Retry</span>
              </button>
            </div>
          ) : myItems.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-3 rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529]">
              <ShoppingBag size={30} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
              <p className="text-sm font-bold text-[#111111] dark:text-white">
                You have not posted any market item yet.
              </p>
              <button
                type="button"
                onClick={() => {
                  resetCreateModal();
                  setCreateOpen(true);
                }}
                className="min-h-[42px] px-5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={15} />
                <span>Post Market</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {myItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3.5 space-y-3"
                >
                  <div
                    onClick={() => setSelectedItemId(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedItemId(item.id);
                      }
                    }}
                    className="flex items-center gap-3 cursor-pointer"
                  >
                    {item.mediaType === 'photo' && item.mediaUrls[0] ? (
                      <ProgressiveImage
                        src={item.mediaUrls[0]}
                        alt={item.title}
                        containerClassName="w-16 h-16 rounded-xl border border-[#DDD6FE] shrink-0 overflow-hidden"
                        className="w-16 h-16 object-cover"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
                        <Video size={22} />
                      </div>
                    )}

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-sm font-bold text-[#111111] dark:text-white truncate">
                          {item.title}
                        </h3>
                        {item.isSponsored && (
                          <span className="px-2 py-0.5 rounded bg-[#6D28D9] text-white text-[10px] font-bold">
                            Sponsored{item.boostEndsLabel ? ` · ${item.boostEndsLabel}` : ''}
                          </span>
                        )}
                        {item.status === 'sold' ? (
                          <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold">
                            SOLD
                          </span>
                        ) : item.status === 'reserved' ? (
                          <span className="px-2 py-0.5 rounded bg-[#4C1D95] text-white text-[10px] font-bold">
                            Reserved
                          </span>
                        ) : null}
                      </div>
                      <p className="text-sm font-extrabold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums">
                        {formatNaira(item.priceNgn)}
                      </p>
                      <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                        {item.location}
                        {item.latestBoostStatus === 'pending' && !item.isSponsored
                          ? ' · Boost pending approval'
                          : ''}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="min-h-[38px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-xs font-semibold text-[#111111] dark:text-white cursor-pointer"
                    >
                      Edit
                    </button>

                    {item.status !== 'sold' ? (
                      <button
                        type="button"
                        onClick={() => handleMarkSold(item)}
                        className="min-h-[38px] rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold cursor-pointer"
                      >
                        Mark as Sold
                      </button>
                    ) : (
                      <div className="min-h-[38px] rounded-xl bg-red-600/10 text-red-600 text-xs font-bold flex items-center justify-center">
                        SOLD
                      </div>
                    )}

                    {item.status !== 'sold' && (
                      <button
                        type="button"
                        onClick={() => openBoostModal(item)}
                        className="min-h-[38px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Flame size={14} />
                        <span>Boost My Market</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      className="min-h-[38px] rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#161221] text-red-600 text-xs font-semibold cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* POST MARKET MODAL */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !creating && setCreateOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateSubmit}
            className="w-full sm:max-w-lg bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-4 shadow-xl max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Post Market (No Scam Zone)
              </h2>
              <button
                type="button"
                onClick={() => !creating && setCreateOpen(false)}
                aria-label="Close"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#4B4458] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {createError && (
              <p
                role="alert"
                className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs font-bold text-red-700 dark:text-red-300"
              >
                {createError}
              </p>
            )}

            {/* Media Picker: 1-5 Photos OR 1 Video (NO Text-only, NO mixing) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-[#111111] dark:text-white">
                  Real Photos (1–5) or 1 Video *
                </label>
                {photoFiles.length > 0 && (
                  <span className="text-xs font-bold text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums">
                    {photoFiles.length}/5
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Camera size={17} />
                  <span>Add Photos ({photoFiles.length}/5)</span>
                </button>

                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="min-h-[46px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Video size={17} />
                  <span>{videoFile ? '1/1 Video Selected' : 'Add 1 Video'}</span>
                </button>
              </div>

              <input
                ref={photoInputRef}
                type="file"
                multiple
                accept="image/*,.heic,.heif"
                className="hidden"
                onChange={handleSelectPhotos}
              />
              <input
                ref={videoInputRef}
                type="file"
                multiple
                accept="video/mp4,video/webm,video/quicktime,video/*"
                className="hidden"
                onChange={handleSelectVideo}
              />

              {/* Photo Carousel & Strip Preview */}
              {photoPreviewUrls.length > 0 && (
                <div className="space-y-2">
                  <SwipeablePhotoGallery
                    images={photoPreviewUrls}
                    compact
                    roundedClass="rounded-2xl"
                  />
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {photoPreviewUrls.map((url, idx) => (
                      <div key={url} className="relative w-14 h-14 shrink-0">
                        <img
                          src={url}
                          alt={`Selected ${idx + 1}`}
                          className="w-14 h-14 rounded-xl object-cover border border-[#DDD6FE]"
                        />
                        <button
                          type="button"
                          onClick={() => removePhotoAt(idx)}
                          aria-label={`Remove photo ${idx + 1}`}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111111] text-white flex items-center justify-center cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Video Cover Preview + Duration */}
              {videoPreviewUrl && (
                <div className="space-y-1.5">
                  <div className="relative">
                    <PostVideoPlayer src={videoPreviewUrl} compact roundedClass="rounded-2xl" />
                    <button
                      type="button"
                      onClick={removeVideo}
                      aria-label="Remove video"
                      className="absolute top-2 right-2 z-20 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <p className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 tabular-nums">
                    Video duration: {formatVideoDuration(videoDurationSeconds)} · Max 0:30
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Title *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Nike Air Sneakers Size 42"
                  className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Price in Naira (₦) *
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  placeholder="e.g. 15000"
                  className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base font-bold text-[#111111] dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Category *
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white"
                >
                  {MARKETPLACE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                  Location in Bori *
                </label>
                <input
                  type="text"
                  list="bori-market-locations"
                  required
                  maxLength={120}
                  value={locationInput}
                  onChange={(e) => setLocationInput(e.target.value)}
                  placeholder="e.g. Bori Market, Kenpoly Gate"
                  className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white"
                />
                <datalist id="bori-market-locations">
                  {BORI_LOCATIONS.map((loc) => (
                    <option key={loc} value={loc} />
                  ))}
                </datalist>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                Description *
              </label>
              <textarea
                rows={3}
                required
                maxLength={1500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="State real condition, size, and where in Bori buyers can inspect before paying..."
                className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 text-base text-[#111111] dark:text-white"
              />
            </div>

            {creating && uploadProgress !== null && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[#4C1D95] dark:text-[#C4B5FD] tabular-nums">
                  <span>
                    {videoFile && videoDurationSeconds
                      ? `Uploading video (${formatVideoDuration(videoDurationSeconds)})`
                      : 'Uploading market...'}
                  </span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-[#4C1D95] transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={creating}
              className="w-full min-h-[46px] rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
            >
              {creating ? 'Posting Market...' : 'Post Real Market'}
            </button>
          </form>
        </div>
      )}

      {renderSellerModals()}

      <FullscreenMediaModal
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerImages(null)}
      />
    </section>
  );
}
