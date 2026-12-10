import crypto from 'node:crypto';
import { db } from './db.ts';

export const OWNER_BIO = 'Owner of Kenpoly Society';

export interface PublicUser {
  id: string;
  fullName: string;
  nickname: string;
  department: string;
  level: string;
  bio: string;
  isOwner: boolean;
  departmentUnlocked: boolean;
  theme: 'light' | 'dark';
  profilePhoto: string | null;
  createdAt: number;
}

export const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const SLIDING_RENEWAL_THRESHOLD_MS = 330 * 24 * 60 * 60 * 1000;

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const actual = crypto.scryptSync(pin, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  ).run(tokenHash, userId, now, expiresAt);
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, userId);

  return token;
}

export function deleteSession(token: string): void {
  const tokenHash = hashSessionToken(token);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function getUserFromToken(token: string): PublicUser | null {
  if (!token || typeof token !== 'string') return null;
  const tokenHash = hashSessionToken(token);
  const now = Date.now();

  const row = db
    .prepare(
      `SELECT u.id, u.full_name, u.nickname, u.department, u.level, u.bio,
              u.is_owner, u.department_unlocked, u.theme, u.profile_photo, u.created_at, u.last_seen_at,
              s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(tokenHash, now) as
    | {
        id: string;
        full_name: string;
        nickname: string;
        department: string;
        level: string;
        bio: string;
        is_owner: number;
        department_unlocked: number;
        theme: string;
        profile_photo: string | null;
        created_at: number;
        last_seen_at: number;
        expires_at: number;
      }
    | undefined;

  if (!row) return null;

  if (row.expires_at - now < SLIDING_RENEWAL_THRESHOLD_MS) {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(
      now + SESSION_TTL_MS,
      tokenHash,
    );
  }

  if (now - (row.last_seen_at || 0) > 15000) {
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, row.id);
  }

  const isOwner = row.is_owner === 1;
  return {
    id: row.id,
    fullName: row.full_name,
    nickname: row.nickname,
    department: row.department,
    level: row.level,
    bio: isOwner ? OWNER_BIO : row.bio,
    isOwner,
    departmentUnlocked: row.department_unlocked === 1,
    theme: row.theme === 'dark' ? 'dark' : 'light',
    profilePhoto: row.profile_photo,
    createdAt: row.created_at,
  };
}

export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function extractCookieToken(cookieHeader?: string, cookieName = 'kenpoly_session'): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key === cookieName) {
      try {
        const val = decodeURIComponent(part.slice(eqIndex + 1).trim());
        return val.length > 0 ? val : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}
