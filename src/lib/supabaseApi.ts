import { handleAdvertRoutes } from './supabase/adverts';
import { handleAuthRoutes } from './supabase/auth';
import { handleExploreRoutes } from './supabase/explore';
import { handleFeedRoutes } from './supabase/feed';
import { handleGroupsRoutes } from './supabase/groups';
import { errorResponse } from './supabase/helpers';
import { handleMarketplaceRoutes } from './supabase/marketplace';
import { handleMessagingRoutes } from './supabase/messaging';
import { handleSocialRoutes } from './supabase/social';

export async function handleSupabaseApiRequest(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const rawUrl =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const parsedUrl = new URL(rawUrl, origin);
  const path = parsedUrl.pathname;
  const method = (init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();

  try {
    const handlers = [
      handleAdvertRoutes,
      handleAuthRoutes,
      handleGroupsRoutes,
      handleSocialRoutes,
      handleFeedRoutes,
      handleMessagingRoutes,
      handleMarketplaceRoutes,
      handleExploreRoutes,
    ];

    for (const handler of handlers) {
      const response = await handler(method, path, parsedUrl, init);
      if (response) {
        return response;
      }
    }

    return errorResponse(`Supabase API endpoint not found: ${method} ${path}`, 404);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unexpected error communicating with Supabase.';
    const isTransient =
      message.toLowerCase().includes('temporary connection error') ||
      message.toLowerCase().includes('failed to fetch') ||
      message.toLowerCase().includes('network');
    return errorResponse(message, isTransient ? 503 : 500);
  }
}
