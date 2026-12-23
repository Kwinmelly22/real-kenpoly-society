export type ThemeMode = 'light' | 'dark';

export type ArtistRoleType = 'artist' | 'non_artist';

export interface User {
  id: string;
  fullName: string;
  nickname: string;
  department: string;
  level: string;
  bio: string;
  isOwner: boolean;
  departmentUnlocked: boolean;
  theme: ThemeMode;
  profilePhoto: string | null;
  coverVideoUrl?: string | null;
  createdAt: number;
  artistRole?: ArtistRoleType | null;
  artistSkill?: string | null;
  artistVerified?: boolean;
}

export interface UserSummary {
  id: string;
  fullName: string;
  nickname: string;
  department: string;
  level: string;
  profilePhoto: string | null;
  isOwner: boolean;
  lastSeenAt?: number | null;
  isOnline?: boolean;
  artistRole?: ArtistRoleType | null;
  artistSkill?: string | null;
  artistVerified?: boolean;
  isFollowing?: boolean;
  isFollowedBy?: boolean;
}

export interface UserProfile extends UserSummary {
  bio: string;
  postsCount: number;
  followersCount: number;
  followingCount: number;
  isFollowing: boolean;
  isFollowedBy?: boolean;
  isBlockedByMe: boolean;
  departmentMemberCount: number;
  coverVideoUrl?: string | null;
  hasActiveStatus?: boolean;
  activeStatusExpiresAt?: number | null;
  createdAt: number;
}

export interface PostCommentReplyPreview {
  id: string;
  authorName: string;
  authorNickname: string;
  content: string;
}

export interface PostComment {
  id: string;
  postId: string;
  userId: string;
  content: string;
  mediaType?: 'text' | 'photo' | 'video' | 'voice';
  mediaUrls?: string[];
  durationSeconds?: number | null;
  replyTo?: PostCommentReplyPreview | null;
  likesCount?: number;
  likedByMe?: boolean;
  editedAt?: number | null;
  createdAt: number;
  author: {
    id: string;
    fullName: string;
    nickname: string;
    department: string;
    level: string;
    profilePhoto: string | null;
    artistSkill?: string | null;
    artistVerified?: boolean;
  };
}

export interface Post {
  id: string;
  userId: string;
  type: 'text' | 'photo' | 'video';
  caption: string;
  mediaUrl: string | null;
  mediaUrls?: string[];
  editedAt?: number | null;
  isPinned?: boolean;
  pinnedAt?: number | null;
  isSponsored?: boolean;
  createdAt: number;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  sharesCount?: number;
  repostsCount?: number;
  repostedByMe?: boolean;
  repostedBy?: {
    id: string;
    fullName: string;
    nickname: string;
    profilePhoto?: string | null;
    repostedAt: number;
  } | null;
  feedEntryId?: string;
  bookmarksCount?: number;
  bookmarkedByMe?: boolean;
  isFollowingAuthor?: boolean;
  isFollowedByAuthor?: boolean;
  comments: PostComment[];
  author: {
    id: string;
    fullName: string;
    nickname: string;
    department: string;
    level: string;
    profilePhoto: string | null;
    isOwner?: boolean;
    artistSkill?: string | null;
    artistVerified?: boolean;
  };
}

export type ChatMessageType = 'text' | 'voice' | 'photo' | 'video' | 'call';
export type DepartmentGroupMessageType = ChatMessageType;

export type CallMessageStatus = 'calling' | 'connected' | 'ended' | 'missed' | 'declined';

export interface CallMessageMeta {
  callId: string;
  callType: 'audio' | 'video';
  status: CallMessageStatus;
  durationSeconds?: number | null;
  mode?: 'dm' | 'group';
}

export interface MessageReplyPreview {
  id: string;
  senderId: string;
  senderName: string;
  type: ChatMessageType;
  content: string;
}

export interface StatusReplyPreview {
  statusId: string;
  statusAuthorId: string;
  statusAuthorName: string;
  mediaType: 'photo' | 'video';
  mediaUrl: string;
  caption: string;
  statusCreatedAt: number;
  replyKind?: 'text' | 'emoji' | 'sticker' | 'photo';
  stickerEmoji?: string | null;
  stickerLabel?: string | null;
  thumbnailDataUrl?: string | null;
  statusExpiresAt?: number | null;
  isExpired?: boolean;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  receiverId: string;
  type: ChatMessageType;
  content: string;
  mediaUrl: string | null;
  mediaUrls?: string[];
  durationSeconds: number | null;
  callMeta?: CallMessageMeta | null;
  statusReply?: StatusReplyPreview | null;
  marketItemId?: string | null;
  isRead?: boolean;
  editedAt?: number | null;
  isDeleted?: boolean;
  replyTo?: MessageReplyPreview | null;
  deliveryStatus?: 'sending' | 'delivered' | 'failed';
  createdAt: number;
}

export interface ChatThread {
  user: UserSummary;
  lastMessage: ChatMessage;
  unreadCount: number;
}

export interface DepartmentGroupMessage {
  id: string;
  groupKey: string;
  senderId: string;
  type: DepartmentGroupMessageType;
  content: string;
  mediaUrl: string | null;
  mediaUrls?: string[];
  durationSeconds: number | null;
  callMeta?: CallMessageMeta | null;
  editedAt?: number | null;
  isDeleted?: boolean;
  replyTo?: MessageReplyPreview | null;
  deliveryStatus?: 'sending' | 'delivered' | 'failed';
  createdAt: number;
  sender: UserSummary;
}

export interface DepartmentGroupSummary {
  groupKey: string;
  name: string;
  department: string;
  level: string;
  description?: string;
  groupPhoto?: string | null;
  memberCount: number;
  isMember: boolean;
  lastMessage: DepartmentGroupMessage | null;
}

export interface DepartmentGroupMember extends UserSummary {
  lastSeenAt: number;
  isOnline: boolean;
}

export interface DepartmentGroupSharedMedia {
  id: string;
  type: 'photo' | 'video';
  content: string;
  mediaUrl: string;
  createdAt: number;
  senderId: string;
  senderName: string;
  senderNickname: string;
}

export interface DepartmentGroupInfo {
  groupKey: string;
  name: string;
  department: string;
  level: string;
  description: string;
  groupPhoto: string | null;
  memberCount: number;
  isMember: boolean;
  notificationsMuted: boolean;
}

export type SchoolUpdatesReactionType = 'like' | 'love' | 'fire' | 'wow';

export interface SchoolUpdatesReactions {
  like: number;
  love: number;
  fire: number;
  wow: number;
}

export interface SchoolUpdatesChannel {
  name: string;
  description: string;
  channelPhoto: string | null;
  followersCount: number;
  isFollowing: boolean;
  isAdmin: boolean;
  isOwner: boolean;
}

export interface SchoolUpdatesAdmin extends UserSummary {
  isMainOwner: boolean;
  addedAt: number;
}

export interface SchoolUpdatesPost {
  id: string;
  authorId: string;
  type: 'text' | 'photo' | 'video';
  content: string;
  mediaUrl: string | null;
  mediaUrls?: string[];
  editedAt?: number | null;
  createdAt: number;
  reactions: SchoolUpdatesReactions;
  myReaction: SchoolUpdatesReactionType | null;
  author: UserSummary;
}

export type EventRsvpStatus = 'going' | 'interested' | 'not_going';

export interface EventComment {
  id: string;
  eventId: string;
  userId: string;
  content: string;
  likesCount?: number;
  likedByMe?: boolean;
  editedAt?: number | null;
  replyToId?: string | null;
  replyToNickname?: string | null;
  createdAt: number;
  author: UserSummary;
}

export interface CampusEvent {
  id: string;
  organizerId: string;
  title: string;
  description: string;
  location: string;
  dressCode: string;
  eventDate: string;
  eventTime: string;
  eventAt: number;
  photoUrl: string;
  createdAt: number;
  goingCount: number;
  interestedCount: number;
  notGoingCount: number;
  myRsvp: EventRsvpStatus | null;
  commentsCount: number;
  organizer: UserSummary;
}

export interface RealGistComment {
  id: string;
  postId: string;
  userId: string;
  content: string;
  likesCount?: number;
  likedByMe?: boolean;
  editedAt?: number | null;
  replyToId?: string | null;
  replyToNickname?: string | null;
  createdAt: number;
  author: UserSummary;
}

export interface RealGistPost {
  id: string;
  userId: string;
  content: string;
  createdAt: number;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  comments: RealGistComment[];
  author: UserSummary;
}

export type MarketplaceStatus = 'available' | 'reserved' | 'sold';
export type BoostPlanId = '3_days' | '7_days';

export interface MarketplaceOrder {
  id: string;
  itemId: string;
  buyerId: string;
  sellerId: string;
  orderType: 'buy' | 'offer';
  offerPrice: number;
  note: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: number;
  updatedAt: number;
  buyer: UserSummary;
}

export interface PendingBoostSummary {
  id: string;
  itemId: string;
  sellerId: string;
  plan: BoostPlanId;
  amountNgn: number;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
}

export interface MarketplaceItem {
  id: string;
  sellerId: string;
  title: string;
  priceNgn: number;
  category: string;
  description: string;
  location: string;
  mediaType: 'photo' | 'video';
  mediaUrls: string[];
  status: MarketplaceStatus;
  reservedForUserId: string | null;
  boostPlan: BoostPlanId | null;
  boostExpiresAt: number | null;
  isSponsored: boolean;
  boostEndsLabel: string | null;
  latestBoostStatus: 'pending' | 'approved' | 'rejected' | null;
  pendingBoostRequest?: PendingBoostSummary | null;
  createdAt: number;
  updatedAt: number;
  seller: UserSummary;
  orders?: MarketplaceOrder[];
}

export interface MarketplaceBoostRequest {
  id: string;
  itemId: string;
  sellerId: string;
  plan: BoostPlanId;
  amountNgn: number;
  receiptUrl: string | null;
  receiptNote: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
  reviewedAt: number | null;
  seller: UserSummary;
  item: {
    id: string;
    title: string;
    priceNgn: number;
    mediaType: 'photo' | 'video';
    mediaUrls: string[];
    location: string;
  };
}

export interface BoriCustomPlace {
  id: string;
  creatorId: string;
  name: string;
  description: string;
  category: string;
  lat: number;
  lng: number;
  photoUrls: string[];
  createdAt: number;
  creator?: UserSummary;
}

export interface ArtistPostComment {
  id: string;
  postId: string;
  userId: string;
  content: string;
  likesCount?: number;
  likedByMe?: boolean;
  editedAt?: number | null;
  replyToId?: string | null;
  replyToNickname?: string | null;
  createdAt: number;
  author: UserSummary;
}

export interface ArtistPost {
  id: string;
  userId: string;
  title: string;
  skill: string;
  priceLabel: string;
  priceNgn: number;
  location: string;
  description: string;
  mediaType: 'photo' | 'video';
  mediaUrls: string[];
  likesCount: number;
  likedByMe: boolean;
  savedByMe: boolean;
  commentsCount: number;
  comments: ArtistPostComment[];
  isFeatured: boolean;
  featuredExpiresAt: number | null;
  boostStatus: 'none' | 'pending' | 'approved' | 'rejected';
  createdAt: number;
  updatedAt: number;
  author: UserSummary;
}

export interface ArtistOnboardingState {
  role: ArtistRoleType | null;
  primarySkill: string | null;
  extraSkills: string[];
  stageName: string;
  location: string;
  bio: string;
  isVerified: boolean;
  verificationStatus: 'none' | 'pending' | 'approved' | 'rejected';
  isDisabled: boolean;
  monthlyPostCount: number;
  freeMonthlyLimit: number;
}

export interface ArtistBoostRequest {
  id: string;
  postId: string;
  artistUserId: string;
  postTitle: string;
  postSkill: string;
  postMediaType: 'photo' | 'video';
  postMediaUrls: string[];
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
  reviewedAt: number | null;
  artist: UserSummary;
}

export interface ArtistVerificationRequest {
  id: string;
  artistUserId: string;
  skill: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
  reviewedAt: number | null;
  artist: UserSummary;
}

export interface ArtistAccountSummary {
  userId: string;
  role: ArtistRoleType;
  primarySkill: string | null;
  extraSkills: string[];
  stageName: string;
  isVerified: boolean;
  isDisabled: boolean;
  postsCount: number;
  user: UserSummary;
}

export type SingerApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface SingerSong {
  id: string;
  title: string;
  audioUrl: string;
  durationSeconds: number | null;
  isSample: boolean;
  createdAt: number;
}

export interface SingerVideo {
  id: string;
  title: string;
  videoUrl: string;
  durationSeconds: number | null;
  createdAt: number;
}

export interface SingerProfile {
  userId: string;
  stageName: string;
  genres: string[];
  vocalType: string;
  location: string;
  bio: string;
  sampleSongUrl: string;
  sampleSongTitle: string;
  availableForCollab: boolean;
  approvalStatus: SingerApprovalStatus;
  rejectionReason?: string | null;
  isDisabled: boolean;
  followersCount: number;
  isFollowing: boolean;
  myCollabStatus?: 'pending' | 'accepted' | 'declined' | null;
  songsCount: number;
  songs: SingerSong[];
  videos: SingerVideo[];
  createdAt: number;
  updatedAt: number;
  user: UserSummary;
}

export interface CollabRequest {
  id: string;
  fromUser: string;
  toUser: string;
  status: 'pending' | 'accepted' | 'declined';
  songIdea: string;
  message: string;
  createdAt: number;
  updatedAt: number;
  fromUserSummary: UserSummary;
  toUserSummary: UserSummary;
  fromStageName?: string | null;
  toStageName?: string | null;
}

export interface OwnerDashboardStats {
  visitsToday: number;
  onlineNow: number;
  totalUsers: number;
  newUsersToday: number;
  mostActiveDepartment: {
    department: string;
    level: string;
    visits: number;
  } | null;
  postsToday: number;
  marketplaceItemsToday: number;
  boostRequests: MarketplaceBoostRequest[];
  artistPosts?: ArtistPost[];
  artistBoostRequests?: ArtistBoostRequest[];
  artistVerificationRequests?: ArtistVerificationRequest[];
  artistAccounts?: ArtistAccountSummary[];
  singerApplications?: SingerProfile[];
  activeAnnouncement?: HomeAnnouncement | null;
  suggestions?: AppSuggestion[];
}

export type OwnerStatCardKey =
  | 'visits'
  | 'online'
  | 'totalUsers'
  | 'newUsers'
  | 'postsToday'
  | 'marketToday'
  | 'activeDepartments';

export interface OwnerVisitDetailItem {
  id: string;
  userId: string;
  fullName: string;
  nickname: string;
  profilePhoto: string | null;
  department: string;
  level: string;
  visitedAt: number;
}

export interface OwnerOnlineUserItem {
  id: string;
  fullName: string;
  nickname: string;
  profilePhoto: string | null;
  department: string;
  level: string;
  lastSeenAt: number;
}

export interface OwnerDirectoryUserItem {
  id: string;
  fullName: string;
  nickname: string;
  profilePhoto: string | null;
  department: string;
  level: string;
  createdAt: number;
}

export interface OwnerPostDetailItem {
  id: string;
  userId: string;
  type: 'text' | 'photo' | 'video';
  previewText: string;
  mediaUrl: string | null;
  createdAt: number;
  author: UserSummary;
}

export interface OwnerMarketDetailItem {
  id: string;
  sellerId: string;
  title: string;
  priceNgn: number;
  mediaType: 'photo' | 'video';
  imageUrl: string | null;
  location: string;
  createdAt: number;
  sellerName: string;
  sellerPhoto: string | null;
}

export interface OwnerDepartmentRankItem {
  department: string;
  level: string;
  visits: number;
}

export type AnonymousReactionEmoji = '❤️' | '😂' | '😮' | '😢' | '🔥' | '👀';

export interface CrushComment {
  id: string;
  postId: string;
  userId: string;
  content: string;
  likesCount?: number;
  likedByMe?: boolean;
  editedAt?: number | null;
  replyToId?: string | null;
  replyToNickname?: string | null;
  createdAt: number;
  author: UserSummary;
}

export interface CrushPost {
  id: string;
  userId: string;
  content: string;
  mediaUrls: string[];
  createdAt: number;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  comments: CrushComment[];
  author: UserSummary;
}

export interface AnonymousPost {
  id: string;
  content: string;
  createdAt: number;
  reactions: AnonymousReactionEmoji[];
  reactionCounts?: Partial<Record<AnonymousReactionEmoji, number>>;
  totalReactions?: number;
  myReaction: AnonymousReactionEmoji | null;
  reportedByMe: boolean;
}

export type NotificationType =
  | 'follow'
  | 'like'
  | 'comment'
  | 'mention'
  | 'message'
  | 'dept_join'
  | 'group_message'
  | 'admin_announcement'
  | 'event_reminder'
  | 'event_comment'
  | 'gist_like'
  | 'gist_comment'
  | 'crush_like'
  | 'crush_comment'
  | 'anon_reaction'
  | 'market_order'
  | 'market_offer'
  | 'boost_update'
  | 'artist_follow'
  | 'artist_booking'
  | 'collab_request'
  | 'missed_call'
  | 'advert_request'
  | 'advert_update';

export interface ArtistProfile {
  id: string;
  userId: string;
  stageName: string;
  category: string;
  bio: string;
  location: string;
  coverPhotoUrl: string | null;
  portfolioUrls: string[];
  followersCount: number;
  bookingsCount: number;
  isFollowing: boolean;
  createdAt: number;
  updatedAt: number;
  user: UserSummary;
}

export interface ArtistBooking {
  id: string;
  artistId: string;
  artistUserId: string;
  requesterId: string;
  bookingType: 'book' | 'collab';
  eventDate: string;
  budgetNote: string;
  message: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: number;
  updatedAt: number;
  requester: UserSummary;
  artistStageName?: string;
  artistCategory?: string;
  artistPhotoUrl?: string | null;
}

export type StatusMediaType = 'photo' | 'video';

export interface UserStatusItem {
  id: string;
  userId: string;
  mediaType: StatusMediaType;
  mediaUrl: string;
  caption: string;
  isTextStatus?: boolean;
  createdAt: number;
  expiresAt: number;
  viewedByMe: boolean;
  viewsCount: number;
  isReshared?: boolean;
  resharedFromName?: string | null;
  resharedFromUserId?: string | null;
  originalStatusId?: string | null;
  originalPostId?: string | null;
  likedByMe?: boolean;
  likesCount?: number;
}

export interface UserStatusGroup {
  user: UserSummary;
  items: UserStatusItem[];
  hasUnviewed: boolean;
  latestCreatedAt: number;
}

export interface StatusViewer {
  id: string;
  fullName: string;
  nickname: string;
  department: string;
  level: string;
  profilePhoto: string | null;
  viewedAt: number;
  liked?: boolean;
  reshared?: boolean;
  replyText?: string | null;
  replyKind?: 'text' | 'emoji' | 'sticker' | 'photo' | null;
  repliedAt?: number | null;
}

export interface SearchStatusResult {
  id: string;
  userId: string;
  mediaType: StatusMediaType;
  mediaUrl: string;
  caption: string;
  isTextStatus?: boolean;
  createdAt: number;
  user: UserSummary;
}

export type SearchExploreKind =
  | 'event'
  | 'marketplace'
  | 'real_gist'
  | 'crush'
  | 'school_update'
  | 'anonymous';

export interface SearchExploreResult {
  kind: SearchExploreKind;
  id: string;
  title: string;
  subtitle: string;
  snippet: string;
  imageUrl: string | null;
  createdAt: number;
}

export interface GlobalSearchResults {
  users: UserSummary[];
  posts: Post[];
  statuses: SearchStatusResult[];
  explore: SearchExploreResult[];
}

export interface HomeAnnouncement {
  id: string;
  message: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface AppSuggestion {
  id: string;
  userId: string;
  category: 'bug' | 'feature';
  message: string;
  screenshotUrl: string | null;
  createdAt: number;
  user: UserSummary;
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  entityId: string | null;
  messageText: string;
  isRead: boolean;
  createdAt: number;
  actor: UserSummary | null;
}

export type AdvertType = 'banner' | 'post' | 'video';
export type AdvertDurationDays = 1 | 3 | 7;
export type AdvertStatus = 'pending' | 'approved' | 'rejected';

export interface AdvertConfig {
  prices: {
    '1': number;
    '3': number;
    '7': number;
  };
  bankName: string;
  accountNumber: string;
  accountName: string;
  updatedAt?: number;
}

export interface AdvertRequest {
  id: string;
  userId: string;
  brandName: string;
  description: string;
  advertType: AdvertType;
  durationDays: AdvertDurationDays;
  priceNgn: number;
  contactLink: string;
  bannerUrl: string;
  bannerMediaType: 'image' | 'video';
  paymentScreenshotUrl: string;
  status: AdvertStatus;
  rejectionReason: string | null;
  createdAt: number;
  reviewedAt: number | null;
  approvedAt: number | null;
  expiresAt: number | null;
  user?: UserSummary;
}

export interface AdvertComment {
  id: string;
  advertId: string;
  userId: string;
  content: string;
  createdAt: number;
  author: UserSummary;
}

export interface ActiveAdvert {
  id: string;
  userId: string;
  brandName: string;
  description: string;
  advertType: AdvertType;
  durationDays: AdvertDurationDays;
  contactLink: string;
  bannerUrl: string;
  bannerMediaType: 'image' | 'video';
  approvedAt: number;
  expiresAt: number;
  author: UserSummary;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  comments: AdvertComment[];
  sharesCount: number;
  repostsCount: number;
  repostedByMe: boolean;
  bookmarksCount: number;
  bookmarkedByMe: boolean;
  viewsCount: number;
}
