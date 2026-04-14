/**
 * Popup ↔ Facebook tab: ask the **content script** for {@link MediaInfo} (it already has capture data).
 * Direct downloads still use background via {@link downloadFile}.
 */

import type { M3u8AddDownloadType, M3u8Mp3AddDownloadType } from '../types';

import type { Download, MediaInfo, PopupModule, SingleInfo } from '@/system/types';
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

/** Base name for `formatFilename`: author + headline when we have {@link SingleInfo.title}. */
function filenameTitleForFacebookSingle(single: SingleInfo, download: Download): string {
    const author = single.author?.trim();
    const head = single.title?.trim();
    if (head) {
        return author ? `${author} · ${head}` : head;
    }
    let t = download.title ?? 'video';
    const q = download.quality;
    if (q && t.endsWith(` — ${q}`)) {
        t = t.slice(0, -(q.length + 3)).trim();
    }
    return t;
}

const popupModule = {
    urlMatches(url) {
        return urlMatchesFacebook(url);
    },

    async getInfo(url, tabId, _tab) {
        return mediaInfoFromTab(tabId, url);
    },

    async downloadItem(download, info) {
        await options.Ready;
        const title = info?.type === 'single'
            ? filenameTitleForFacebookSingle(info, download)
            : (download.title ?? 'video');

        if (download.format !== 'm3u8') {
            await downloadFile('popup', download.url, {
                title,
                quality: download.quality,
                extension: download.format,
            });
        }
        else {
            const data: M3u8AddDownloadType = {
                url: download.url,
                title,
                quality: download.quality,
                qualityLabel: download.videoQuality?.label,
            };

            const activeTab = await getActiveTab();
            if (typeof activeTab?.id !== 'number') {
                throw new Error('No active tab. Keep the Facebook tab focused and try again.');
            }

            await runtimeMessageInstance('popup').send(CONTENT_MESSAGE_PAGE, 'add m3u8 download', data, activeTab.id);
        }
    },

    async convertToMp3(bitrate, startTime, endTime, info) {
        if (!info || info.type !== 'single') {
            throw new Error('MP3 conversion is only available for a single video page.');
        }

        const downloads = info.downloads.filter(d => d.format === 'm3u8' && d.type !== 'VideoOnly');

        // Lowest quality number
        const download = downloads.reduce((prev, curr) => {
            const prevQuality = prev.qualityNumber ?? 0;
            const currQuality = curr.qualityNumber ?? 0;

            return currQuality < prevQuality ? curr : prev;
        }) ?? downloads[0];

        if (!download) {
            throw new Error('No suitable m3u8 download found for conversion');
        }

        await options.Ready;

        const { length } = info;
        const title = filenameTitleForFacebookSingle(info, download);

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
