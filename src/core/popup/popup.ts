/**
 * Popup ↔ Facebook tab: ask the **content script** for {@link MediaInfo} (it already has capture data).
 * Direct downloads still use background via {@link downloadFile}.
 */

import type { M3u8Mp3AddDownloadType } from '../types';

import type { Download, MediaInfo, PopupModule } from '@/system/types';
import { CONTENT_MESSAGE_PAGE } from '@/core/constants';
import { options, runtimeMessageInstance } from '@/core/common/globals';
import { getActiveTab, urlMatchesFacebook } from '@/core/common/helpers';
import { downloadFile } from '../common/functions';

/** One request: current tab’s content script returns whatever it captured from the page. */
async function mediaInfoFromTab(tabId: number, url: string): Promise<MediaInfo> {
    const response = await runtimeMessageInstance('popup').send<{ url: string }, { info: MediaInfo }>(
        CONTENT_MESSAGE_PAGE,
        'get video info',
        { url },
        tabId,
    );

    if (response.error) {
        throw new Error(response.message);
    }

    return response.data.info;
}

function pickLowestQualityDownload(downloads: Download[]): Download | undefined {
    if (downloads.length === 0) {
        return undefined;
    }
    return downloads.reduce((prev, curr) => {
        const prevQ = prev.qualityNumber ?? 0;
        const currQ = curr.qualityNumber ?? 0;
        return currQ < prevQ ? curr : prev;
    });
}

const popupModule = {
    urlMatches(url) {
        return urlMatchesFacebook(url);
    },

    async getInfo(url, tabId, _tab) {
        return mediaInfoFromTab(tabId, url);
    },

    async downloadItem(download, _info) {
        await options.Ready;
        const title = download.title ?? 'video';

        await downloadFile('popup', download.url, {
            title,
            quality: download.quality,
            extension: download.format,
        });
    },

    async convertToMp3(bitrate, startTime, endTime, info) {
        if (!info || info.type !== 'single') {
            throw new Error('MP3 conversion is only available for a single video page.');
        }

        const progressive = info.downloads.filter(
            d => d.format === 'mp4' && d.type !== 'VideoOnly',
        );
        const download = pickLowestQualityDownload(progressive);

        if (!download) {
            throw new Error('No suitable MP4 stream found for MP3 conversion.');
        }

        await options.Ready;

        const { length } = info;
        const title = download.title ?? 'video';

        const data: M3u8Mp3AddDownloadType = {
            url: download.url,
            title,
            bitrate,
            length,
            startTime,
            endTime,
        };

        const activeTab = await getActiveTab();
        if (typeof activeTab?.id !== 'number') {
            throw new Error('No active tab. Keep the Facebook tab focused and try again.');
        }

        await runtimeMessageInstance('popup').send(CONTENT_MESSAGE_PAGE, 'add m3u8 mp3 download', data, activeTab.id);
    },

    async downloadThumbnail(thumbnail, info) {
        if (!info || info.type !== 'single') {
            throw new Error('Thumbnails are only available for a single video page.');
        }

        const filename = `${info.title} thumbnail [${thumbnail.label}].jpg`;

        await downloadFile('popup', thumbnail.url, { filename });
    },
} satisfies PopupModule;

export { popupModule };
