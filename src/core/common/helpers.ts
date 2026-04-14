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
 * Best-effort stable key for the current video (query `v`, /videos/{id}, reel slug, or full URL).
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

        const reel = u.pathname.match(/\/reel\/([^/?#]+)/);
        if (reel?.[1])
            return reel[1];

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
