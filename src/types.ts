export type ThemeMode = 'light' | 'dark';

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
  createdAt: number;
}

export interface UserSummary {
  id: string;
  fullName: string;
  nickname: string;
  department: string;
  level: string;
  profilePhoto: string | null;
  isOwner: boolean;
}

export interface UserProfile extends UserSummary {
  bio: string;
  postsCount: number;
  followersCount: number;
  followingCount: number;
  isFollowing: boolean;
  isBlockedByMe: boolean;
  departmentMemberCount: number;
  createdAt: number;
}

export interface PostComment {
  id: string;
  postId: string;
  userId: string;
  content: string;
  mediaUrls?: string[];
  createdAt: number;
  author: {
    id: string;
    fullName: string;
    nickname: string;
    department: string;
    level: string;
    profilePhoto: string | null;
  };
}

export interface Post {
  id: string;
  userId: string;
  type: 'text' | 'photo' | 'video';
  caption: string;
  mediaUrl: string | null;
  mediaUrls?: string[];
  createdAt: number;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  comments: PostComment[];
  author: {
    id: string;
    fullName: string;
    nickname: string;
    department: string;
    level: string;
    profilePhoto: string | null;
    isOwner?: boolean;
  };
}

export type ChatMessageType = 'text' | 'voice' | 'photo' | 'video';
export type DepartmentGroupMessageType = ChatMessageType;

export interface ChatMessage {
  id: string;
  senderId: string;
  receiverId: string;
  type: ChatMessageType;
  content: string;
  mediaUrl: string | null;
  mediaUrls?: string[];
  durationSeconds: number | null;
  isRead?: boolean;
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
  createdAt: number;
  reactions: SchoolUpdatesReactions;
  myReaction: SchoolUpdatesReactionType | null;
  author: UserSummary;
}

export type NotificationType =
  | 'follow'
  | 'like'
  | 'comment'
  | 'mention'
  | 'message'
  | 'dept_join'
  | 'group_message'
  | 'admin_announcement';

export interface NotificationItem {
  id: string;
  type: NotificationType;
  entityId: string | null;
  messageText: string;
  isRead: boolean;
  createdAt: number;
  actor: UserSummary | null;
}
