/**
 * Facebook acquisition: MAIN-world posts `FB_VIDEO_DATA`; we validate and map to {@link SingleInfo} / {@link Download}.
 */

import type { Download, ListInfo, QualityLabel, SingleInfo, Thumbnail } from '@/system/types';

import { isFacebookReelSurfaceUrl } from '@/core/common/helpers';

import { resolveFacebookReelVideoIdFromHref } from './facebook-reel-resolve';

/** Dispatched after capture store merges new wire videos (reel UI + debounced remount). */
export const RVD_FB_CAPTURE_UPDATED_EVENT = 'rvd-fb-capture-updated' as const;

const capturedByVideoId = new Map<string, SingleInfo>();
const permalinkByVideoId = new Map<string, string>();
let listenerAttached = false;

function downloadDedupeKey(d: Download): string {
    return d.url;
}

function sortDownloadsByQualityDesc(downloads: Download[]): void {
    downloads.sort((a, b) => (b.qualityNumber ?? 0) - (a.qualityNumber ?? 0));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function qualityLabelForHeight(qualityNumber: number): QualityLabel {
    if (qualityNumber >= 4320)
        return '8k';
    if (qualityNumber >= 2160)
        return '4k';
    if (qualityNumber >= 1440)
        return '2k';
    if (qualityNumber >= 1080)
        return '1080';
    if (qualityNumber >= 720)
        return 'hd';

    return 'sd';
}

/** Intercept sends SD/HD + optional dimensions; default tiers when missing. */
function qualityNumberFromWire(quality: string, width?: number, height?: number): number {
    const h = height ?? 0;
    const w = width ?? 0;
    if (h > 0)
        return h;
    if (w > 0)
        return w;
    const t = String(quality).trim().toUpperCase();
    if (t === 'HD')
        return 720;
    if (t === 'SD')
        return 480;

    return 480;
}

function num(v: unknown): number | undefined {
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function bitrateFromFbcdnUrl(url: string): number | undefined {
    try {
        const m = url.match(/[?&]bitrate=(\d+)/i);
        if (!m)
            return undefined;
        const n = Number.parseInt(m[1]!, 10);

        return Number.isFinite(n) ? n : undefined;
    }
    catch {
        return undefined;
    }
}

function buildDownloadDisplayTitle(videoTitle: string, author: string | undefined, qualityLabel: string): string {
    const vt = videoTitle.trim();
    const head = author?.trim()
        ? `${author.trim()} · ${vt || 'Video'}`
        : (vt || 'Video');

    return `${head} — ${qualityLabel}`;
}

function listDownloadRowFromParentSingle(single: SingleInfo, d: Download): Download {
    const headline = single.title?.trim() || single.id;
    const title = buildDownloadDisplayTitle(headline, single.author, d.quality);

    let filesize = d.filesize;
    if ((!filesize || filesize <= 0) && single.length > 0) {
        const bps = bitrateFromFbcdnUrl(d.url);
        if (bps)
            filesize = Math.round((bps * single.length) / 8);
    }

    return { ...d, title, filesize };
}

function progressiveUrlsToDownloads(
    urls: unknown,
    ctx: { videoId: string; videoTitle: string; author?: string; durationSeconds?: number },
): Download[] {
    if (!Array.isArray(urls))
        return [];

    type Row = { url: string; quality: string; width?: number; height?: number; bandwidth?: number; fps?: number };
    const rows: Row[] = [];

    for (const item of urls) {
        if (!isRecord(item))
            continue;
        const url = typeof item.url === 'string' ? item.url : '';
        if (!url || url.includes('.mpd') || url.includes('.m3u8'))
            continue;
        const type = (typeof item.type === 'string' ? item.type : 'progressive').toLowerCase();
        if (type !== 'progressive')
            continue;

        const quality = typeof item.quality === 'string' ? item.quality : 'SD';
        rows.push({
            url,
            quality,
            width: num(item.width),
            height: num(item.height),
            bandwidth: num(item.bandwidth),
            fps: num(item.fps),
        });
    }

    rows.sort((a, b) => qualityNumberFromWire(b.quality, b.width, b.height) - qualityNumberFromWire(a.quality, a.width, a.height));

    const seen = new Set<string>();
    const deduped: Row[] = [];
    for (const r of rows) {
        if (seen.has(r.url))
            continue;
        seen.add(r.url);
        deduped.push(r);
    }

    const { videoTitle, author, durationSeconds } = ctx;

    return deduped.map((u, index) => {
        const qn = qualityNumberFromWire(u.quality, u.width, u.height);
        const qualityLabel = u.quality.trim() || 'SD';
        const bitrateBps = u.bandwidth ?? bitrateFromFbcdnUrl(u.url);
        let filesize: number | undefined;
        if (bitrateBps && durationSeconds && durationSeconds > 0)
            filesize = Math.round((bitrateBps * durationSeconds) / 8);

        const label = qualityLabelForHeight(qn);
        const videoQuality: { label: QualityLabel; fps?: number } = { label };
        if (u.fps !== undefined)
            videoQuality.fps = u.fps;

        return {
            type: 'AudioVideo' as const,
            id: `fb-${ctx.videoId}-progressive-${index}-${qn}`,
            title: buildDownloadDisplayTitle(videoTitle, author, qualityLabel),
            quality: qualityLabel,
            qualityNumber: qn,
            url: u.url,
            format: 'mp4',
            filesize,
            videoQuality,
            width: u.width,
            height: u.height,
        };
    });
}

function dedupeDownloadIds(downloads: Download[]): void {
    const idCounts: Record<string, number> = {};

    downloads.forEach((download) => {
        if (typeof idCounts[download.id] !== 'undefined') {
            idCounts[download.id]! += 1;
            download.id += `-${idCounts[download.id]}`;
        }
        else {
            idCounts[download.id] = 1;
        }
    });
}

function dedupeDownloadsByUrl(downloads: Download[]): Download[] {
    const seen = new Set<string>();
    const out: Download[] = [];
    for (const d of downloads) {
        const key = downloadDedupeKey(d);
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push(d);
    }
    sortDownloadsByQualityDesc(out);
    return out;
}

function unknownWireItemToSingleInfo(raw: Record<string, unknown>): SingleInfo | null {
    const videoId = typeof raw.videoId === 'string' ? raw.videoId : '';
    if (!videoId)
        return null;

    const title = typeof raw.title === 'string' ? raw.title : '';
    const author = typeof raw.author === 'string' ? raw.author : '';
    const duration = typeof raw.duration === 'number' && Number.isFinite(raw.duration) ? raw.duration : 0;
    const thumbnail = typeof raw.thumbnail === 'string' ? raw.thumbnail : '';
    const descriptionRaw = typeof raw.description === 'string' ? raw.description.trim() : '';

    const videoEl = typeof document !== 'undefined' ? document.querySelector('video') : null;
    const lengthFromDom = videoEl && Number.isFinite(videoEl.duration)
        ? Math.round(videoEl.duration)
        : 0;
    const length = duration > 0 ? Math.round(duration) : lengthFromDom;

    const videoTitle = title || readOgTitle() || (typeof document !== 'undefined' ? document.title : '') || 'Facebook video';

    const downloads = progressiveUrlsToDownloads(raw.urls, {
        videoId,
        videoTitle,
        author: author || undefined,
        durationSeconds: length > 0 ? length : undefined,
    });
    if (downloads.length === 0)
        return null;

    dedupeDownloadIds(downloads);

    const thumb = thumbnail || undefined;
    const thumbnails: Thumbnail[] | undefined = thumb
        ? [{ label: 'preview', url: thumb }]
        : undefined;

    return {
        type: 'single',
        id: videoId,
        title: videoTitle,
        length,
        description: descriptionRaw || undefined,
        author: author || undefined,
        downloads,
        thumbnailUrl: thumb,
        thumbnails,
    };
}

function mergeSingleInfoDownloads(target: SingleInfo, incoming: SingleInfo): void {
    const byKey = new Map<string, Download>();
    for (const d of target.downloads)
        byKey.set(downloadDedupeKey(d), { ...d });
    for (const d of incoming.downloads)
        byKey.set(downloadDedupeKey(d), { ...d });

    target.downloads = [...byKey.values()];
    sortDownloadsByQualityDesc(target.downloads);
    dedupeDownloadIds(target.downloads);
}

function dispatchCaptureUpdated(): void {
    if (typeof window === 'undefined')
        return;
    window.dispatchEvent(new CustomEvent(RVD_FB_CAPTURE_UPDATED_EVENT));
}

function mergeCapturedWireVideos(videos: unknown[]): void {
    let changed = false;

    for (const item of videos) {
        if (!isRecord(item))
            continue;
        const incoming = unknownWireItemToSingleInfo(item);
        if (!incoming)
            continue;

        changed = true;
        const permalink = typeof item.permalink === 'string' ? item.permalink : '';
        const existing = capturedByVideoId.get(incoming.id);

        if (existing) {
            mergeSingleInfoDownloads(existing, incoming);
            if (incoming.title?.trim())
                existing.title = incoming.title.trim();
            if (incoming.author?.trim())
                existing.author = incoming.author;
            if (incoming.description)
                existing.description = incoming.description;
            if (incoming.thumbnailUrl)
                existing.thumbnailUrl = incoming.thumbnailUrl;
            if (incoming.thumbnails?.length)
                existing.thumbnails = incoming.thumbnails;
            if (incoming.length > 0)
                existing.length = incoming.length;
            if (permalink)
                permalinkByVideoId.set(incoming.id, permalink);
        }
        else {
            capturedByVideoId.set(incoming.id, incoming);
            if (permalink)
                permalinkByVideoId.set(incoming.id, permalink);
        }
    }

    if (changed)
        dispatchCaptureUpdated();
}

function onWindowMessage(event: MessageEvent): void {
    if (typeof window !== 'undefined' && event.origin !== window.location.origin)
        return;
    const d = event.data;
    if (!d || typeof d !== 'object' || d.type !== 'FB_VIDEO_DATA')
        return;
    const videos = d.videos;
    if (!Array.isArray(videos) || videos.length === 0)
        return;

    mergeCapturedWireVideos(videos);
}

export function initFacebookVideoCapture(): void {
    if (listenerAttached || typeof window === 'undefined')
        return;
    listenerAttached = true;
    window.addEventListener('message', onWindowMessage);
}

function readOgTitle(): string | undefined {
    if (typeof document === 'undefined')
        return undefined;

    return document.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? undefined;
}

/** Reel id → row in `capturedByVideoId` (caller {@link singleInfoFromCapture} ensures reel surface). */
function pickSingleInfoForPage(pageUrl: string): SingleInfo | null {
    if (capturedByVideoId.size === 0)
        return null;

    const reelId = resolveFacebookReelVideoIdFromHref(pageUrl);
    if (!reelId)
        return null;

    return capturedByVideoId.get(reelId) ?? null;
}

export function listInfoFromAllCapture(): ListInfo | null {
    if (capturedByVideoId.size === 0)
        return null;

    const seenKeys = new Set<string>();
    const combined: Download[] = [];

    for (const single of capturedByVideoId.values()) {
        for (const d of single.downloads) {
            const key = `${single.id}\x1f${downloadDedupeKey(d)}`;
            if (seenKeys.has(key))
                continue;
            seenKeys.add(key);
            combined.push(listDownloadRowFromParentSingle(single, d));
        }
    }

    if (combined.length === 0)
        return null;

    dedupeDownloadIds(combined);

    return { type: 'list', downloads: combined };
}

export function singleInfoFromCapture(pageUrl: string): SingleInfo | null {
    if (!isFacebookReelSurfaceUrl(pageUrl))
        return null;

    const stored = pickSingleInfoForPage(pageUrl);
    if (!stored || stored.downloads.length === 0)
        return null;

    const downloads = dedupeDownloadsByUrl([...stored.downloads]);
    dedupeDownloadIds(downloads);

    const videoEl = typeof document !== 'undefined' ? document.querySelector('video') : null;
    const lengthFromDom = videoEl && Number.isFinite(videoEl.duration)
        ? Math.round(videoEl.duration)
        : 0;
    const length = stored.length > 0 ? stored.length : lengthFromDom;

    const title = stored.title || readOgTitle() || (typeof document !== 'undefined' ? document.title : '') || 'Facebook video';
    const thumbRaw = stored.thumbnailUrl
        || (typeof document !== 'undefined'
            ? document.querySelector('meta[property="og:image"]')?.getAttribute('content')
            : undefined);
    const thumb = thumbRaw ?? undefined;

    return {
        type: 'single',
        id: stored.id,
        title,
        length,
        author: stored.author,
        description: stored.description,
        downloads,
        thumbnailUrl: thumb,
        thumbnails: thumb
            ? [{ label: 'preview', url: thumb }]
            : stored.thumbnails,
        subtitles: stored.subtitles,
    };
}
