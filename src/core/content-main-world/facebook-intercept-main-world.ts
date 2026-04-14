/**
 * Facebook — MAIN world network tap for Royal Video Downloader.
 *
 * Runs in the page context (not the extension isolated world) so `fetch` / XHR are the same
 * objects Facebook uses. For each matching response we parse video-shaped JSON and send
 * `{ type: 'FB_VIDEO_DATA', videos }` via `postMessage` to the isolated content script
 * (`facebook-capture-store.ts` merges into memory).
 */

declare global {
    interface Window {
        __rvdFbNetIntercept?: boolean;
    }
    interface XMLHttpRequest {
        _rvdFbUrl?: string | URL;
    }
}

type PlayStreamType = "progressive" | "hls" | "dash";

export interface WirePlayableRow {
    url: string;
    quality: string;
    type: PlayStreamType;
    width?: number;
    height?: number;
    bandwidth?: number;
    fps?: number;
}

export interface WireVideo {
    videoId: string;
    title: string;
    author: string;
    permalink: string;
    duration: number;
    thumbnail: string;
    description: string;
    urls: WirePlayableRow[];
}

interface FbVideoCtx {
    title?: string;
    author?: string;
    storyPermalink?: string;
}

function isRecord(x: unknown): x is Record<string, unknown> {
    return typeof x === "object" && x !== null && !Array.isArray(x);
}

const GRAPHQL_SEGMENT = "/api/graphql/";
const MAX_WALK_DEPTH = 52;

function isFacebookUrl(url: string): boolean {
    if (!url || typeof url !== "string") {
        return false;
    }
    try {
        const u = new URL(url, window.location.origin);
        const h = u.hostname.toLowerCase();
        return (
            h === "facebook.com" ||
            h.endsWith(".facebook.com") ||
            h === "fb.com" ||
            h.endsWith(".fb.com") ||
            h === "fb.watch" ||
            h.endsWith(".fb.watch")
        );
    } catch {
        return false;
    }
}

function normalizePathname(pathname: string | undefined): string {
    const p = (pathname ?? "/").replace(/\/+$/, "");
    return p || "/";
}

function isActivePageDocumentUrl(url: string): boolean {
    if (!isFacebookUrl(url)) {
        return false;
    }
    try {
        const req = new URL(url, window.location.origin);
        const loc = new URL(window.location.href);
        if (req.origin !== loc.origin) {
            return false;
        }
        return (
            normalizePathname(req.pathname) === normalizePathname(loc.pathname)
        );
    } catch {
        return false;
    }
}

function isGraphQlUrl(url: string): boolean {
    return isFacebookUrl(url) && url.includes(GRAPHQL_SEGMENT);
}

function requestUrlFromFetchArgs(
    args: Parameters<typeof window.fetch>,
): string {
    const first = args[0];
    if (typeof first === "string") {
        return first;
    }
    if (first instanceof URL) {
        return first.href;
    }
    if (first && typeof first === "object" && typeof first.url === "string") {
        return first.url;
    }
    return "";
}

function sliceBalancedObject(str: string, anchorIndex: number): string | null {
    if (anchorIndex < 0 || anchorIndex >= str.length) {
        return null;
    }
    const start = str.lastIndexOf("{", anchorIndex);
    if (start === -1) {
        return null;
    }
    let depth = 0;
    let inString = false;
    let escape = false;
    let quote: string | null = null;
    for (let i = start; i < str.length; i++) {
        const c = str[i]!;
        if (escape) {
            escape = false;
            continue;
        }
        if (c === "\\" && inString) {
            escape = true;
            continue;
        }
        if (!inString) {
            if (c === '"' || c === "'") {
                inString = true;
                quote = c;
                continue;
            }
            if (c === "{") {
                depth++;
            } else if (c === "}") {
                depth--;
                if (depth === 0) {
                    return str.substring(start, i + 1);
                }
            }
            continue;
        }
        if (c === quote) {
            inString = false;
        }
    }
    return null;
}

function extractFullVideoNodes(text: string): Record<string, unknown>[] {
    const results: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    const markers = ['"__typename":"Video"', '"__typename": "Video"'];
    for (const marker of markers) {
        let idx = 0;
        while (true) {
            const pos = text.indexOf(marker, idx);
            if (pos === -1) {
                break;
            }
            const jsonStr = sliceBalancedObject(text, pos);
            if (jsonStr && jsonStr.length > 50 && !seen.has(jsonStr)) {
                seen.add(jsonStr);
                try {
                    const obj = JSON.parse(jsonStr) as unknown;
                    if (
                        isRecord(obj) &&
                        obj.__typename === "Video" &&
                        obj.id &&
                        obj.videoDeliveryResponseFragment
                    ) {
                        results.push(obj);
                    }
                } catch {
                    /* ignore */
                }
            }
            idx = pos + 1;
        }
    }
    return results;
}

function extractProgressiveDeliveryBlocks(
    text: string,
): { id: string; videoDeliveryResponseResult: unknown }[] {
    const results: { id: string; videoDeliveryResponseResult: unknown }[] = [];
    const marker = '"progressive_urls":';
    let idx = 0;
    const seen = new Set<string>();
    while (true) {
        const pos = text.indexOf(marker, idx);
        if (pos === -1) {
            break;
        }
        const jsonStr = sliceBalancedObject(text, pos);
        if (jsonStr && jsonStr.length > 100 && !seen.has(jsonStr)) {
            seen.add(jsonStr);
            try {
                const obj = JSON.parse(jsonStr) as unknown;
                if (!isRecord(obj)) {
                    idx = pos + 1;
                    continue;
                }
                const hasUrls =
                    Array.isArray(obj.progressive_urls) &&
                    obj.progressive_urls.length > 0;
                const id = obj.id ?? obj.video_id;
                if (hasUrls && id != null) {
                    results.push({
                        id: String(id),
                        videoDeliveryResponseResult: obj,
                    });
                }
            } catch {
                /* ignore */
            }
        }
        idx = pos + 1;
    }
    return results;
}

function extractCreationStoryPayload(
    text: string,
): Record<string, unknown> | null {
    const marker = '"creation_story":';
    let idx = 0;
    while (true) {
        const pos = text.indexOf(marker, idx);
        if (pos === -1) {
            break;
        }
        const jsonStr = sliceBalancedObject(text, pos);
        if (jsonStr && jsonStr.length > 200) {
            try {
                const obj = JSON.parse(jsonStr) as unknown;
                if (!isRecord(obj)) {
                    idx = pos + 1;
                    continue;
                }
                if (obj.creation_story) {
                    return {
                        video: { creation_story: obj.creation_story },
                    };
                }
                const video = obj.video;
                if (isRecord(video) && video.creation_story) {
                    return obj;
                }
                const attachments = obj.attachments;
                if (Array.isArray(attachments)) {
                    const first = attachments[0];
                    if (isRecord(first)) {
                        const media = first.media;
                        if (isRecord(media) && media.__typename === "Video") {
                            return { video: { creation_story: obj } };
                        }
                    }
                }
            } catch {
                /* ignore */
            }
        }
        idx = pos + 1;
    }
    return null;
}

function postVideosToExtension(seenByVideoId: Map<string, WireVideo>): void {
    const videos = [...seenByVideoId.values()].filter(
        (v) => v.urls.length > 0,
    );
    if (videos.length === 0) {
        return;
    }
    window.postMessage({ type: "FB_VIDEO_DATA", videos }, "*");
}

function coerceUrlString(maybeUri: unknown): string {
    if (typeof maybeUri === "string" && maybeUri.length > 0) {
        return maybeUri;
    }
    if (maybeUri && typeof maybeUri === "object") {
        const o = maybeUri as Record<string, unknown>;
        if (typeof o.uri === "string") {
            return o.uri;
        }
        if (typeof o.url === "string") {
            return o.url;
        }
    }
    return "";
}

function pickThumbnailUri(v: Record<string, unknown>): string {
    const candidates: unknown[] = [
        v.preferred_thumbnail,
        v.thumbnailImage,
        v.image,
        v.full_image,
        v.cover_photo,
        isRecord(v.story) ? v.story.cover_photo : undefined,
    ];
    for (const c of candidates) {
        const uri =
            coerceUrlString(c) ||
            (isRecord(c) && c.image ? coerceUrlString(c.image) : "");
        if (uri) {
            return uri;
        }
    }
    return "";
}

function captionPlainText(captionish: unknown): string {
    if (typeof captionish === "string") {
        return captionish;
    }
    if (isRecord(captionish) && typeof captionish.text === "string") {
        return captionish.text;
    }
    return "";
}

function metaNumber(md: unknown, keys: string[]): number | undefined {
    if (!isRecord(md)) {
        return undefined;
    }
    for (const key of keys) {
        const val = md[key];
        if (typeof val === "number" && Number.isFinite(val)) {
            return val;
        }
    }
    return undefined;
}

function pushPlayableRow(
    list: WirePlayableRow[],
    url: string,
    quality: string,
    streamType: PlayStreamType,
    dims?: {
        width?: number;
        height?: number;
        bandwidth?: number;
        fps?: number;
    },
): void {
    const u = typeof url === "string" ? url.trim() : "";
    if (!u) {
        return;
    }
    const row: WirePlayableRow = {
        url: u,
        quality: quality || "Unknown",
        type: streamType,
    };
    if (dims) {
        if (dims.width !== undefined) {
            row.width = dims.width;
        }
        if (dims.height !== undefined) {
            row.height = dims.height;
        }
        if (dims.bandwidth !== undefined) {
            row.bandwidth = dims.bandwidth;
        }
        if (dims.fps !== undefined) {
            row.fps = dims.fps;
        }
    }
    list.push(row);
}

function collectUrlsFromDelivery(
    delivery: unknown,
    list: WirePlayableRow[],
): void {
    if (!isRecord(delivery)) {
        return;
    }

    const progressiveUrls = delivery.progressive_urls;
    if (Array.isArray(progressiveUrls)) {
        for (const p of progressiveUrls) {
            if (!isRecord(p) || p.failure_reason) {
                continue;
            }
            const link = coerceUrlString(p.progressive_url);
            if (!link) {
                continue;
            }
            const md = isRecord(p.metadata) ? p.metadata : {};
            const w =
                metaNumber(md, ["width", "WIDTH"]) ??
                (typeof p.width === "number" ? p.width : undefined);
            const h =
                metaNumber(md, ["height", "HEIGHT"]) ??
                (typeof p.height === "number" ? p.height : undefined);
            const bw = metaNumber(md, [
                "bandwidth",
                "BANDWIDTH",
                "bitrate",
                "BITRATE",
            ]);
            const fps = metaNumber(md, [
                "frame_rate",
                "frameRate",
                "fps",
                "FPS",
            ]);
            const quality =
                typeof md.quality === "string" ? md.quality : "Unknown";
            pushPlayableRow(list, link, quality, "progressive", {
                width: w,
                height: h,
                bandwidth: bw,
                fps,
            });
        }
    }

    const nativeHd = coerceUrlString(delivery.browser_native_hd_url);
    const nativeSd = coerceUrlString(delivery.browser_native_sd_url);
    if (nativeHd) {
        pushPlayableRow(list, nativeHd, "720p", "progressive", {});
    }
    if (nativeSd) {
        pushPlayableRow(list, nativeSd, "480p", "progressive", {});
    }

    const dashUrl =
        coerceUrlString(delivery.dash_manifest_url) ||
        coerceUrlString(delivery.dash_manifest);
    if (dashUrl && dashUrl.includes(".mpd")) {
        pushPlayableRow(list, dashUrl, "DASH", "dash", {});
    } else {
        const dashList = delivery.dash_manifest_urls;
        if (Array.isArray(dashList)) {
            for (const d of dashList) {
                if (!isRecord(d) || d.failure_reason) {
                    continue;
                }
                const u = coerceUrlString(d.manifest_url);
                if (u && u.includes(".mpd")) {
                    pushPlayableRow(list, u, "DASH", "dash", {});
                    break;
                }
            }
        }
    }

    const hlsUrl =
        coerceUrlString(delivery.hls_playlist_uri) ||
        coerceUrlString(delivery.hls_playlist_url) ||
        coerceUrlString(delivery.hls_url);
    if (hlsUrl && hlsUrl.includes(".m3u8")) {
        pushPlayableRow(list, hlsUrl, "HLS", "hls", {});
    } else {
        const hlsList = delivery.hls_playlist_urls;
        if (Array.isArray(hlsList)) {
            for (const h of hlsList) {
                if (!isRecord(h) || h.failure_reason) {
                    continue;
                }
                const u = coerceUrlString(h.hls_playlist_url ?? h.uri);
                if (u && u.includes(".m3u8")) {
                    pushPlayableRow(list, u, "HLS", "hls", {});
                    break;
                }
            }
        }
    }
}

function videoNodeToWire(
    v: Record<string, unknown>,
    ctx: FbVideoCtx,
): WireVideo | null {
    const fragment = v.videoDeliveryResponseFragment;
    const delivery = isRecord(fragment)
        ? fragment.videoDeliveryResponseResult
        : undefined;
    if (delivery === undefined) {
        return null;
    }

    const titleFromCtx = ctx.title ?? "";
    const name = v.name;
    const titleFromNode =
        typeof name === "string" && name.trim()
            ? name.trim().substring(0, 200)
            : "";

    const description =
        captionPlainText(v.video_caption) ||
        captionPlainText(v.savable_description) ||
        captionPlainText(v.title_text_with_entities) ||
        "";

    const durationSec = v.playable_duration_in_ms
        ? Number(v.playable_duration_in_ms) / 1000
        : typeof v.length_in_second === "number"
          ? v.length_in_second
          : typeof v.playable_duration === "number"
            ? v.playable_duration
            : 0;

    const owner = v.owner;
    const ownerName =
        isRecord(owner) && typeof owner.name === "string" ? owner.name : "";

    const wire: WireVideo = {
        videoId: String(v.id),
        title: titleFromCtx || titleFromNode,
        author: ctx.author || ownerName,
        permalink:
            (typeof v.permalink_url === "string" ? v.permalink_url : "") ||
            (typeof v.shareable_url === "string" ? v.shareable_url : "") ||
            (typeof v.url === "string" ? v.url : "") ||
            ctx.storyPermalink ||
            "",
        duration: durationSec,
        thumbnail: pickThumbnailUri(v),
        description: description ? description.substring(0, 4000) : "",
        urls: [],
    };

    collectUrlsFromDelivery(delivery, wire.urls);
    const playableUrl = v.playable_url;
    if (
        wire.urls.length === 0 &&
        typeof playableUrl === "string" &&
        playableUrl.trim()
    ) {
        pushPlayableRow(
            wire.urls,
            playableUrl.trim(),
            "Unknown",
            "progressive",
            {},
        );
    }
    return wire.urls.length > 0 ? wire : null;
}

function mergeWireVideo(target: WireVideo, source: WireVideo | null): void {
    if (!source) {
        return;
    }
    if (source.title && !target.title) {
        target.title = source.title;
    }
    if (source.author && !target.author) {
        target.author = source.author;
    }
    if (source.description && !target.description) {
        target.description = source.description;
    }
    if (source.thumbnail && !target.thumbnail) {
        target.thumbnail = source.thumbnail;
    }
    if (source.permalink && !target.permalink) {
        target.permalink = source.permalink;
    }
    if (source.duration > (target.duration || 0)) {
        target.duration = source.duration;
    }

    function rowKey(row: WirePlayableRow): string {
        if (row.type === "hls" || row.type === "dash") {
            return row.url;
        }
        try {
            const u = new URL(row.url);
            const h = u.hostname.toLowerCase();
            if (h.includes("fbcdn.net") || h.includes("facebook.com")) {
                return `${row.type}|${row.quality}|${u.pathname}`;
            }
        } catch {
            /* fall through */
        }
        return row.url;
    }

    const byKey = new Map<string, WirePlayableRow>();
    for (const r of target.urls) {
        byKey.set(rowKey(r), r);
    }
    for (const r of source.urls) {
        byKey.set(rowKey(r), r);
    }
    target.urls = [...byKey.values()];
}

function findVideosInJson(
    obj: unknown,
    ctx: FbVideoCtx,
    seen: Map<string, WireVideo>,
    depth: number,
): void {
    if (depth > MAX_WALK_DEPTH || !obj || typeof obj !== "object") {
        return;
    }

    const o = obj as Record<string, unknown>;
    const nextCtx: FbVideoCtx = { ...ctx };

    const message = o.message;
    if (isRecord(message) && message.text && !nextCtx.title) {
        nextCtx.title = String(message.text)
            .split("\n")[0]!
            .replace(/#\S+/g, "")
            .trim()
            .substring(0, 200);
    }

    const storyOwner = o.story_bucket_owner;
    if (isRecord(storyOwner) && storyOwner.name && !nextCtx.author) {
        nextCtx.author = String(storyOwner.name).trim();
    }

    const storyCard = o.story_card_info;
    if (isRecord(storyCard)) {
        const permalinkInfo = storyCard.permalink_info;
        if (isRecord(permalinkInfo) && permalinkInfo.uri) {
            nextCtx.storyPermalink = String(permalinkInfo.uri);
        }
    }

    if (isRecord(o.owner) && typeof o.owner.name === "string") {
        nextCtx.author = o.owner.name;
    } else {
        const actors = o.actors;
        if (Array.isArray(actors)) {
            const firstActor = actors[0];
            if (isRecord(firstActor) && firstActor.name && !nextCtx.author) {
                nextCtx.author = String(firstActor.name);
            }
        } else if (
            !nextCtx.author &&
            o.__typename === "User" &&
            typeof o.name === "string" &&
            o.name.trim()
        ) {
            nextCtx.author = o.name.trim();
        }
    }

    if (
        o.__typename === "Video" &&
        o.id &&
        o.videoDeliveryResponseFragment
    ) {
        const id = String(o.id);
        const parsed = videoNodeToWire(o, nextCtx);
        if (parsed) {
            if (!seen.has(id)) {
                seen.set(id, parsed);
            } else {
                const existing = seen.get(id);
                if (existing) {
                    mergeWireVideo(existing, parsed);
                }
            }
        }
    }

    const children = Array.isArray(obj) ? obj : Object.values(o);
    for (const child of children) {
        if (child && typeof child === "object") {
            findVideosInJson(child, nextCtx, seen, depth + 1);
        }
    }
}

function processGraphQlResponseBody(body: string): void {
    if (!body || typeof body !== "string") {
        return;
    }
    const seen = new Map<string, WireVideo>();
    for (const line of body.split("\n")) {
        const t = line.trim();
        if (!t || (t[0] !== "{" && t[0] !== "[")) {
            continue;
        }
        if (
            !t.includes("Video") &&
            !t.includes("progressive_url") &&
            !t.includes("videoDeliveryResponseFragment") &&
            !t.includes("unified_stories")
        ) {
            continue;
        }
        try {
            findVideosInJson(JSON.parse(t) as unknown, {}, seen, 0);
        } catch {
            /* ignore line */
        }
    }
    postVideosToExtension(seen);
}

function processDocumentResponseBody(
    _url: string,
    responseText: string,
): void {
    if (!responseText || typeof responseText !== "string") {
        return;
    }
    const seen = new Map<string, WireVideo>();
    const trimmed = responseText.trim();

    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
            findVideosInJson(JSON.parse(trimmed) as unknown, {}, seen, 0);
        } catch {
            /* not strict JSON */
        }
    }

    const looksLikeHtml =
        trimmed.startsWith("<!") ||
        trimmed.startsWith("<html") ||
        trimmed.includes("</html>") ||
        (trimmed.length > 500 && trimmed.includes("<"));

    if (looksLikeHtml) {
        const story = extractCreationStoryPayload(responseText);
        if (story) {
            try {
                findVideosInJson(story, {}, seen, 0);
            } catch {
                /* ignore */
            }
        }

        for (const node of extractFullVideoNodes(responseText)) {
            try {
                findVideosInJson(node, {}, seen, 0);
            } catch {
                /* ignore */
            }
        }

        for (const block of extractProgressiveDeliveryBlocks(responseText)) {
            const minimal: Record<string, unknown> = {
                id: block.id,
                videoDeliveryResponseFragment: {
                    videoDeliveryResponseResult: block.videoDeliveryResponseResult,
                },
            };
            try {
                const w = videoNodeToWire(minimal, {});
                if (w) {
                    const existing = seen.get(block.id);
                    if (existing) {
                        mergeWireVideo(existing, w);
                    } else {
                        seen.set(block.id, w);
                    }
                }
            } catch {
                /* ignore */
            }
        }
    }

    postVideosToExtension(seen);
}

function scheduleBodyRead(
    response: Response,
    consume: (text: string) => void,
): void {
    void response
        .clone()
        .text()
        .then(consume)
        .catch(() => {});
}

/**
 * Idempotent: safe to call from the MAIN-world bundle entry.
 */
export function installRvdFacebookIntercept(): void {
    if (typeof window !== "undefined" && window.__rvdFbNetIntercept) {
        return;
    }
    if (typeof window !== "undefined") {
        window.__rvdFbNetIntercept = true;
    }

    const nativeFetch = window.fetch.bind(window);
    window.fetch = async function patchedFetch(
        ...args: Parameters<typeof window.fetch>
    ) {
        const response = await nativeFetch(...args);
        try {
            const resourceUrl = requestUrlFromFetchArgs(args);
            if (!resourceUrl || !isFacebookUrl(resourceUrl)) {
                return response;
            }
            if (isGraphQlUrl(resourceUrl)) {
                scheduleBodyRead(response, processGraphQlResponseBody);
            } else if (isActivePageDocumentUrl(resourceUrl)) {
                scheduleBodyRead(response, (text) =>
                    processDocumentResponseBody(resourceUrl, text),
                );
            }
        } catch {
            /* never break fetch */
        }
        return response;
    };

    const xhrOpen = XMLHttpRequest.prototype.open;
    const xhrSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function openPatched(
        method: string,
        url: string | URL,
        ...rest: unknown[]
    ) {
        this._rvdFbUrl = url;
        return xhrOpen.apply(this, [method, url, ...rest] as Parameters<
            typeof xhrOpen
        >);
    };

    XMLHttpRequest.prototype.send = function sendPatched(...sendArgs: unknown[]) {
        const url = this._rvdFbUrl;
        const urlStr =
            typeof url === "string"
                ? url
                : url instanceof URL
                  ? url.href
                  : "";
        if (urlStr && isFacebookUrl(urlStr)) {
            if (isGraphQlUrl(urlStr)) {
                this.addEventListener("load", function onLoadGql() {
                    try {
                        processGraphQlResponseBody(this.responseText);
                    } catch {
                        /* ignore */
                    }
                });
            } else if (isActivePageDocumentUrl(urlStr)) {
                this.addEventListener("load", function onLoadDoc() {
                    try {
                        processDocumentResponseBody(urlStr, this.responseText);
                    } catch {
                        /* ignore */
                    }
                });
            }
        }
        return xhrSend.apply(this, sendArgs as Parameters<typeof xhrSend>);
    };

    function runDeferredDomPass(pageUrl: string): void {
        setTimeout(() => {
            const html =
                document.documentElement?.outerHTML;
            if (html && html.length > 5000) {
                processDocumentResponseBody(pageUrl, html);
            }
        }, 2500);
    }

    function bootstrapCurrentPage(): void {
        const pageUrl = window.location.href;
        if (!isFacebookUrl(pageUrl)) {
            return;
        }
        void nativeFetch(pageUrl, { credentials: "include", redirect: "follow" })
            .then((r) => r.text())
            .then((text) => processDocumentResponseBody(pageUrl, text))
            .catch(() => {});
        runDeferredDomPass(pageUrl);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", bootstrapCurrentPage);
    } else {
        bootstrapCurrentPage();
    }
}
