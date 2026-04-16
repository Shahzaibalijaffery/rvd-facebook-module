import { isFacebookReelSurfaceUrl } from '@/core/common/helpers';

/**
 * Reels hub (`/reel`): pick the tile closest to a viewport focal point (center-ish).
 * Only numeric `data-video-id` on elements that also have `data-video-length` (reel tiles).
 */
export function resolveReelHubVideoIdFromDom(): string | null {
    if (typeof document === 'undefined')
        return null;

    const nodes = document.querySelectorAll('[data-video-id][data-video-length]');
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight * 0.42;
    let bestId: string | null = null;
    let bestDist = Infinity;

    for (const el of nodes) {
        const raw = el.getAttribute('data-video-id');
        if (!raw || !/^\d+$/.test(raw))
            continue;

        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0)
            continue;

        const ecx = r.left + r.width / 2;
        const ecy = r.top + r.height / 2;
        const d = (ecx - cx) ** 2 + (ecy - cy) ** 2;
        if (d < bestDist) {
            bestDist = d;
            bestId = raw;
        }
    }

    return bestId;
}

/**
 * Reel surface only: `/reel/<segment>` → segment; `/reel` → {@link resolveReelHubVideoIdFromDom}.
 * Returns null if URL is not a reel surface or hub has no qualifying tile.
 */
export function resolveFacebookReelVideoIdFromHref(href: string): string | null {
    try {
        if (!isFacebookReelSurfaceUrl(href))
            return null;

        const path = new URL(href).pathname.replace(/\/+$/, '') || '/';

        if (path === '/reel')
            return resolveReelHubVideoIdFromDom();

        const m = path.match(/^\/reel\/([^/]+)$/);

        return m?.[1] ?? null;
    }
    catch {
        return null;
    }
}
