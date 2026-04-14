/**
 * Facebook-specific **acquisition** only: MAIN-world script posts arbitrary JSON; we validate at runtime
 * and normalize into {@link SingleInfo} / {@link Download} from `@/system/types` — the same structures
 * the rest of the extension uses for any site (Dailymotion, YouTube module, etc.).
 *
 * Storage is extension types only; `permalinkByVideoId` is a side index (Facebook wire field) because
 * `SingleInfo` has no permalink field.
 */

import type { Download, ListInfo, QualityLabel, SingleInfo, Thumbnail } from '@/system/types';

import { extractFacebookVideoKey } from '@/core/common/helpers';

const capturedByVideoId = new Map<string, SingleInfo>();
/** Same keys as `capturedByVideoId` — permalink from FB payload for URL matching only. */
const permalinkByVideoId = new Map<string, string>();

let listenerAttached = false;

function isLikelyFacebookCdnHostname(hostname: string): boolean {
    const h = hostname.toLowerCase();
    return h.includes('fbcdn.net') || h.includes('facebook.com');
}

/**
 * Facebook rotates signed query params on the same progressive file; treat path + quality as one stream.
 * HLS/DASH stay on full URL (paths/tokens differ per request).
 */
function downloadDedupeKey(d: Download): string {
    if (d.format === 'm3u8' || d.format === 'mpd')
        return d.url;

    try {
        const u = new URL(d.url);
        if (isLikelyFacebookCdnHostname(u.hostname)) {
            const qn = d.qualityNumber ?? 0;
            return `${d.format}|${d.type}|${qn}|${u.pathname}`;
        }
    }
    catch {
        /* use full URL */
    }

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

function qualityNumberFromWireSource(quality: string, width?: number, height?: number): number {
    const h = height ?? 0;
    const w = width ?? 0;
    if (h > 0)
        return h;
    if (w > 0)
        return w;
    const digits = String(quality).match(/(\d{3,4})/);
    if (digits)
        return Number.parseInt(digits[1]!, 10);
    const lower = String(quality).toLowerCase();
    if (lower.includes('1080'))
        return 1080;
    if (lower.includes('720'))
        return 720;
    if (lower.includes('480'))
        return 480;
    if (lower.includes('360'))
        return 360;
    return 720;
}

function progressiveQualityRank(quality: string): number {
    const q = String(quality).trim();
    const map: Record<string, number> = {
        '1080p': 10,
        HD: 9,
        '720p': 8,
        '480p': 7,
        '360p': 6,
        '270p': 5,
        '240p': 4,
        SD: 3,
        '180p': 2,
        MP4: 1,
        HLS: 5,
        DASH: 5,
        Auto: 4,
        Unknown: 0,
    };
    if (map[q] !== undefined)
        return map[q]!;
    const digits = q.match(/(\d{3,4})/);
    if (digits)
        return Number.parseInt(digits[1]!, 10) / 100;
    return 0;
}

function numberFromUnknown(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Bits per second from fbcdn `bitrate=` query when GraphQL omits bandwidth. */
function bitrateFromFbcdnUrl(url: string): number | undefined {
    try {
        const match = url.match(/[?&]bitrate=(\d+)/i);
        if (!match)
            return undefined;
        const n = Number.parseInt(match[1]!, 10);

        return Number.isFinite(n) ? n : undefined;
    }
    catch {
        return undefined;
    }
}

function readWireMetadataNumbers(md: Record<string, unknown>): {
    width?: number;
    height?: number;
    bandwidth?: number;
    fps?: number;
} {
    const pick = (...keys: string[]) => {
        for (const k of keys) {
            const v = numberFromUnknown(md[k]);
            if (v !== undefined)
                return v;
        }
        return undefined;
    };

    return {
        width: pick('width', 'WIDTH'),
        height: pick('height', 'HEIGHT'),
        bandwidth: pick('bandwidth', 'BANDWIDTH', 'bitrate', 'BITRATE'),
        fps: pick('frame_rate', 'frameRate', 'fps', 'FPS'),
    };
}

/** Facebook often puts a readable rep name in the `tag=` query (e.g. `dash_baseline_1_v1`). */
function tagFromFbcdnUrl(url: string): string | undefined {
    try {
        const match = url.match(/[?&]tag=([^&]+)/i);
        if (!match)
            return undefined;
        const decoded = decodeURIComponent(match[1]!.replace(/\+/g, ' '));

        return decoded.trim() || undefined;
    }
    catch {
        return undefined;
    }
}

function downloadRowLabelFromWire(quality: string, height?: number, width?: number, url?: string): string {
    const q = String(quality).trim();
    if (q && q !== 'Unknown')
        return q;
    if (height && height > 0)
        return `${height}p`;
    if (width && width > 0)
        return `${width}w`;
    const fromTag = url ? tagFromFbcdnUrl(url) : undefined;
    if (fromTag)
        return fromTag;

    return 'Unknown';
}

function buildDownloadDisplayTitle(
    videoTitle: string,
    author: string | undefined,
    qualityLabel: string,
): string {
    const vt = videoTitle.trim();
    const head = author?.trim()
        ? `${author.trim()} · ${vt || 'Video'}`
        : (vt || 'Video');

    return `${head} — ${qualityLabel}`;
}

/**
 * {@link ListInfo} rows must not reuse {@link Download.title} from capture time — that used page-level
 * `document.title` / og:title for every clip. Rebuild from the parent {@link SingleInfo} (merged per `videoId`).
 */
function listDownloadRowFromParentSingle(single: SingleInfo, d: Download): Download {
    const headline = single.title?.trim() || single.id;
    const title = buildDownloadDisplayTitle(headline, single.author, d.quality);

    let filesize = d.filesize;
    if ((!filesize || filesize <= 0) && single.length > 0) {
        const bps = bitrateFromFbcdnUrl(d.url);
        if (bps)
            filesize = Math.round((bps * single.length) / 8);
    }

    return {
        ...d,
        title,
        filesize,
    };
}

interface ProgressiveWireRow {
    url: string;
    quality: string;
    type: string;
    width?: number;
    height?: number;
    bandwidth?: number;
    fps?: number;
}

function progressiveWireRowDedupeKey(row: ProgressiveWireRow): string {
    if (row.type !== 'progressive')
        return row.url; // HLS/DASH tokens differ per request — full URL

    try {
        const u = new URL(row.url);
        if (isLikelyFacebookCdnHostname(u.hostname))
            return `p|${row.quality}|${u.pathname}`;
    }
    catch {
        /* use full URL */
    }

    return row.url;
}

function progressiveUnknownArrayToDownloads(
    urls: unknown,
    ctx: {
        videoId: string;
        videoTitle: string;
        author?: string;
        durationSeconds?: number;
    },
): Download[] {
    if (!Array.isArray(urls))
        return [];

    const progressive: ProgressiveWireRow[] = [];

    for (const item of urls) {
        if (!isRecord(item))
            continue;
        const url = typeof item.url === 'string' ? item.url : '';
        const typeRaw = typeof item.type === 'string' ? item.type : '';
        const type = typeRaw.toLowerCase();
        const quality = typeof item.quality === 'string' ? item.quality : 'Unknown';
        if (!url)
            continue;

        const isMuxed = type === 'progressive' || type === 'native' || type === 'mp4';
        const isHls = type === 'hls' || url.includes('.m3u8');
        const isDash = type === 'dash' || url.includes('.mpd');
        if (!isMuxed && !isHls && !isDash)
            continue;

        const wireType = isHls ? 'hls' : isDash ? 'dash' : 'progressive';

        let width = numberFromUnknown(item.width);
        let height = numberFromUnknown(item.height);
        let bandwidth = numberFromUnknown(item.bandwidth);
        let fps: number | undefined;

        const nestedMd = item.metadata;
        if (isRecord(nestedMd)) {
            const m = readWireMetadataNumbers(nestedMd);
            width = width ?? m.width;
            height = height ?? m.height;
            bandwidth = bandwidth ?? m.bandwidth;
            fps = m.fps;
        }

        progressive.push({
            url,
            quality,
            type: wireType,
            width,
            height,
            bandwidth,
            fps,
        });
    }

    const sorted = [...progressive].sort(
        (a, b) => progressiveQualityRank(b.quality) - progressiveQualityRank(a.quality),
    );

    const seenKey = new Set<string>();
    const deduped: ProgressiveWireRow[] = [];
    for (const u of sorted) {
        const key = progressiveWireRowDedupeKey(u);
        if (seenKey.has(key))
            continue;
        seenKey.add(key);
        deduped.push(u);
    }

    const { videoTitle, author, durationSeconds } = ctx;

    return deduped.map((u, index) => {
        const qn = qualityNumberFromWireSource(u.quality, u.width, u.height);
        const qualityLabel = downloadRowLabelFromWire(u.quality, u.height, u.width, u.url);
        const format = u.url.includes('.m3u8')
            ? 'm3u8'
            : u.url.includes('.mpd')
                ? 'mpd'
                : 'mp4';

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
            id: `fb-${ctx.videoId}-${u.type}-${index}-${qn}`,
            title: buildDownloadDisplayTitle(videoTitle, author, qualityLabel),
            quality: qualityLabel,
            qualityNumber: qn,
            url: u.url,
            format,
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

/** Runtime parse of MAIN-world message item → {@link SingleInfo} or discard. */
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

    const downloads = progressiveUnknownArrayToDownloads(raw.urls, {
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

function mergeCapturedWireVideos(videos: unknown[]): void {
    for (const item of videos) {
        if (!isRecord(item))
            continue;
        const incoming = unknownWireItemToSingleInfo(item);
        if (!incoming)
            continue;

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
}

function onWindowMessage(event: MessageEvent): void {
    if (event.source !== window)
        return;
    if (event.data?.type !== 'FB_VIDEO_DATA')
        return;
    const videos = event.data.videos;
    if (!Array.isArray(videos) || videos.length === 0)
        return;


    mergeCapturedWireVideos(videos);
}

/**
 * Listen for `postMessage` from the injected MAIN-world script.
 */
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

function pickSingleInfoForPage(pageUrl: string): SingleInfo | null {
    if (capturedByVideoId.size === 0)
        return null;

    const key = extractFacebookVideoKey(pageUrl);
    if (key) {
        const byId = capturedByVideoId.get(key);
        if (byId)
            return byId;

        for (const [id, info] of capturedByVideoId) {
            const pl = permalinkByVideoId.get(id) ?? '';
            if (pl && (pl.includes(key) || key.includes(id)))
                return info;
        }

        for (const [id, info] of capturedByVideoId) {
            if (key.includes(id) || id.includes(key))
                return info;
        }
    }

    const sorted = [...capturedByVideoId.values()].sort(
        (a, b) => b.downloads.length - a.downloads.length,
    );
    return sorted[0] ?? null;
}

/**
 * All captures on feed / Reels hub / Stories tray as `ListInfo`.
 * Dedupe keys include `SingleInfo.id` so two different videos never drop each other’s row when
 * `downloadDedupeKey` collides (e.g. same fbcdn pathname pattern or debug DASH host quirks).
 */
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

/**
 * {@link SingleInfo} from captured data, ready for the same popup pipeline as any other module.
 */
export function singleInfoFromCapture(pageUrl: string): SingleInfo | null {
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


