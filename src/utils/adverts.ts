export function formatAdvertNaira(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return `₦${safe.toLocaleString('en-NG')}`;
}

export function formatAdvertRemaining(expiresAt: number | null, now = Date.now()): string {
  if (!expiresAt || expiresAt <= now) return 'Expired';
  const diffMs = expiresAt - now;
  const totalMinutes = Math.max(1, Math.ceil(diffMs / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${mins}m left`;
  return `${mins}m left`;
}

export function resolveSafeAdvertLink(raw: string | undefined | null): {
  href: string;
  label: string;
} | null {
  const value = (raw || '').trim();
  if (!value) return null;
  const lower = value.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    return null;
  }

  // Phone number -> WhatsApp link
  const digitsOnly = value.replace(/[\s\-()+]/g, '');
  if (/^\d{10,15}$/.test(digitsOnly)) {
    const waNumber = digitsOnly.startsWith('0') && digitsOnly.length === 11
      ? `234${digitsOnly.slice(1)}`
      : digitsOnly;
    return {
      href: `https://wa.me/${waNumber}`,
      label: 'Chat on WhatsApp',
    };
  }

  // Instagram handle -> Instagram URL
  if (value.startsWith('@') && /^@[a-zA-Z0-9._]{2,30}$/.test(value)) {
    return {
      href: `https://instagram.com/${value.slice(1)}`,
      label: `Instagram (${value})`,
    };
  }

  // Explicit http(s) URL
  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      const host = parsed.hostname.toLowerCase();
      if (host.includes('wa.me') || host.includes('whatsapp.com')) {
        return { href: parsed.toString(), label: 'Chat on WhatsApp' };
      }
      if (host.includes('instagram.com')) {
        return { href: parsed.toString(), label: 'Open Instagram' };
      }
      return { href: parsed.toString(), label: 'Visit Link' };
    } catch {
      return null;
    }
  }

  // Domain without scheme
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+/.test(value)) {
    try {
      const parsed = new URL(`https://${value}`);
      const host = parsed.hostname.toLowerCase();
      if (host.includes('wa.me') || host.includes('whatsapp.com')) {
        return { href: parsed.toString(), label: 'Chat on WhatsApp' };
      }
      if (host.includes('instagram.com')) {
        return { href: parsed.toString(), label: 'Open Instagram' };
      }
      return { href: parsed.toString(), label: 'Visit Link' };
    } catch {
      return null;
    }
  }

  return null;
}
