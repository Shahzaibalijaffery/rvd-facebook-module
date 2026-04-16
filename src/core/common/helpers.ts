export function urlMatchesFacebook(url: string): boolean {
    try {
        const u = new URL(url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:')
            return false;

        const host = u.hostname.toLowerCase();

        if (host === 'fb.watch' || host === 'www.fb.watch')
            return true;

        return host === 'facebook.com' || host.endsWith('.facebook.com');
    }
    catch {
        return false;
    }
}

/**
 * Best-effort stable key for non-reel Facebook video URLs (`?v=`, `/videos/{id}`, fb.watch slug, else full href).
 * Reel paths (`/reel`, `/reel/…`) are not parsed here — use `facebook-reel-resolve` in the content layer.
 */
export function extractFacebookVideoKey(url: string): string | null {
    try {
        const u = new URL(url);
        const v = u.searchParams.get('v');

        if (v)
            return v;

        const videoPath = u.pathname.match(/\/videos\/(\d+)/);
        if (videoPath?.[1])
            return videoPath[1];

        if (u.hostname.replace(/^www\./, '') === 'fb.watch') {
            const slug = u.pathname.replace(/^\//, '').split('/')[0];
            if (slug)
                return slug;
        }

        return u.href;
    }
    catch {
        return null;
    }
}

/**
 * Pages where the popup should use `ListInfo` (all captured videos), not a single permalink match.
 * - Home feed and Reels hub.
 * - Story viewer URLs (`/stories/{bucketId}/{storyKey}/`) where GraphQL returns a whole bucket;
 *   the intercept merges many clips — list mode shows them together.
 */
/** `/reel` or `/reel/{id}` on Facebook-class hosts (Reels viewer / hub). */
export function isFacebookReelSurfaceUrl(href: string): boolean {
    try {
        if (!urlMatchesFacebook(href))
            return false;
        const path = new URL(href).pathname.replace(/\/+$/, '') || '/';

        return /^\/reel(\/[^/]+)?$/.test(path);
    }
    catch {
        return false;
    }
}

/** `/reel/<segment>` only (not the `/reel` hub). Popup uses `SingleInfo` only here; all other pages use `ListInfo`. */
export function isFacebookReelSingleViewerUrl(href: string): boolean {
    if (!isFacebookReelSurfaceUrl(href))
        return false;
    try {
        const path = new URL(href).pathname.replace(/\/+$/, '') || '/';

        return path !== '/reel';
    }
    catch {
        return false;
    }
}

export function isFacebookAggregatedListPageUrl(url: string): boolean {
    try {
        const u = new URL(url);
        if (!u.hostname.toLowerCase().endsWith('facebook.com'))
            return false;

        const path = u.pathname.replace(/\/+$/, '') || '/';

        if (path === '/' || path === '/reel')
            return true;

        return path.startsWith('/stories/');
    }
    catch {
        return false;
    }
}

export async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    return tab ?? null;
}

export function formatBytes(bytes: number): string {
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));

    return bytes === 0 ? '0B' : `${Number.parseFloat((bytes / (1024 ** i)).toFixed(1))}${sizes[i]}`;
}
