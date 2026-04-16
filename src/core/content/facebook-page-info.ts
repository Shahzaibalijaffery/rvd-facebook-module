import type { MediaInfo } from '@/system/types';

import { isFacebookAggregatedListPageUrl, isFacebookReelSingleViewerUrl } from '@/core/common/helpers';
import { CONTENT_MESSAGE_PAGE } from '@/core/constants';
import { runtimeMessageInstance } from '@/core/common/globals';

import { listInfoFromAllCapture, singleInfoFromCapture } from './facebook-capture-store';

const RETRY_INTERVAL_MS = 400;
const DEFAULT_MAX_WAIT_MS = 8000;

function mediaInfoFromCapture(pageUrl: string): MediaInfo {
    if (isFacebookAggregatedListPageUrl(pageUrl)) {
        const list = listInfoFromAllCapture();
        if (list && list.downloads.length > 0)
            return list;

        throw new Error(
            'No videos captured yet. For the feed or Reels, scroll so clips load. For Stories, wait for the tray to load, then open the extension again.',
        );
    }

    if (isFacebookReelSingleViewerUrl(pageUrl)) {
        const single = singleInfoFromCapture(pageUrl);
        if (single && single.downloads.length > 0)
            return single;

        throw new Error(
            'No video URLs for this reel yet. Let it load, then try again.',
        );
    }

    const list = listInfoFromAllCapture();
    if (list && list.downloads.length > 0)
        return list;

    throw new Error(
        'No videos captured yet. Scroll the page so clips load, then open the extension again.',
    );
}

async function mediaInfoFromCaptureWithRetry(
    pageUrl: string,
    maxWaitMs: number = DEFAULT_MAX_WAIT_MS,
): Promise<MediaInfo> {
    const deadline = Date.now() + maxWaitMs;
    let lastError = new Error(
        'No video URLs found yet. Let the video load on the page, then try again.',
    );

    while (Date.now() < deadline) {
        try {
            return mediaInfoFromCapture(pageUrl);
        }
        catch (error) {
            lastError = error instanceof Error ? error : new Error(String(error));
            await new Promise(resolve => setTimeout(resolve, RETRY_INTERVAL_MS));
        }
    }

    throw lastError;
}

/**
 * Popup → content (same message name as Dailymotion’s background handler; {@link Message.targetPage} differs).
 */
export function registerFacebookPageVideoInfo(): void {
    const runtimeMessage = runtimeMessageInstance(CONTENT_MESSAGE_PAGE);

    runtimeMessage.on<{ url: string }, { info: MediaInfo }>(
        'get video info',
        async (data, { ok, fail }) => {
            try {
                const info = await mediaInfoFromCaptureWithRetry(data.url);
                return ok({ info });
            }
            catch (error) {
                return fail(error instanceof Error ? error.message : String(error));
            }
        },
    );
}
