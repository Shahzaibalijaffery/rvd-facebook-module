/**
 * Injects a download control into the Reels action bar (isolated world).
 * Data: {@link singleInfoFromCapture}; downloads: {@link downloadFile} → background.
 */

import type { Download, SingleInfo } from '@/system/types';

import { downloadFile } from '@/core/common/functions';
import { isFacebookReelSurfaceUrl } from '@/core/common/helpers';
import { CONTENT_MESSAGE_PAGE } from '@/core/constants';

import { RVD_FB_CAPTURE_UPDATED_EVENT, singleInfoFromCapture } from './facebook-capture-store';

const ATTR = 'data-rvd-fb-reel-dl';
const STYLE_ID = 'rvd-fb-reel-dl-style';
const MENU_OPEN = 'rvd-fb-reel-dl-open';

function reelSurfaceActive(): boolean {
    return typeof location !== 'undefined' && isFacebookReelSurfaceUrl(location.href);
}

function findReelActionBarFrom(el: Element | null): HTMLElement | null {
    let cur: Element | null = el;
    for (let i = 0; i < 15 && cur; i++) {
        cur = cur.parentElement;
        if (!cur || cur.children.length < 4)
            continue;
        const children = [...cur.children];
        const has = (label: string) =>
            children.some(c => c.querySelector(`[aria-label="${label}"]`));
        if (has('Like') && has('Comment') && has('Share'))
            return cur as HTMLElement;
    }
    return null;
}

function findBestReelActionBar(): HTMLElement | null {
    const shares = [...document.querySelectorAll('[aria-label="Share"]')];
    if (shares.length === 0)
        return null;

    const vh = window.innerHeight || 0;
    let best: HTMLElement | null = null;
    let bestTop = Infinity;
    const fallback: { bar: HTMLElement; rect: DOMRect }[] = [];

    for (const share of shares) {
        const bar = findReelActionBarFrom(share);
        if (!bar)
            continue;
        const rect = bar.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0)
            continue;
        if (rect.bottom < 0 || rect.top > vh)
            continue;

        if (rect.top >= 0) {
            if (rect.top < bestTop) {
                bestTop = rect.top;
                best = bar;
            }
        }
        else {
            fallback.push({ bar, rect });
        }
    }

    if (best)
        return best;

    const targetCy = vh * 0.4;
    let bestScore = Infinity;
    for (const { bar, rect } of fallback) {
        const cy = rect.top + rect.height / 2;
        const dist = Math.abs(cy - targetCy);
        if (dist < bestScore) {
            bestScore = dist;
            best = bar;
        }
    }
    return best;
}

function ensureStyles(): void {
    if (document.getElementById(STYLE_ID))
        return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
.${MENU_OPEN} .rvd-fb-reel-dl-menu{display:block}
.rvd-fb-reel-dl-wrap{position:relative;overflow:visible!important}
.rvd-fb-reel-dl-menu{
  position:absolute;right:0;bottom:calc(100% + 6px);min-width:160px;max-height:260px;overflow:auto;
  padding:6px 0;border-radius:10px;background:rgba(24,25,26,.96);box-shadow:0 10px 28px rgba(0,0,0,.45);
  border:1px solid rgba(255,255,255,.08);z-index:2147483647;display:none;
}
.rvd-fb-reel-dl-item{
  display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;
  color:rgba(255,255,255,.92);font:600 13px/1.1 system-ui,sans-serif;cursor:pointer;user-select:none;
}
.rvd-fb-reel-dl-item:hover{background:rgba(255,255,255,.08)}
.rvd-fb-reel-dl-tag{font-size:10px;font-weight:700;text-transform:uppercase;padding:2px 6px;border-radius:999px;background:rgba(255,255,255,.12)}
.rvd-fb-reel-dl-muted{opacity:.75}
.rvd-fb-reel-dl-btn{cursor:pointer;display:flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:50%;background:rgba(0,0,0,.35)}
.rvd-fb-reel-dl-btn:hover{background:rgba(0,0,0,.5)}
`;
    document.documentElement.appendChild(style);
}

function closeMenus(): void {
    document.querySelectorAll(`.${MENU_OPEN}`).forEach((n) => {
        n.classList.remove(MENU_OPEN);
    });
}

function sortDownloads(ds: Download[]): Download[] {
    return [...ds].sort((a, b) => (b.qualityNumber ?? 0) - (a.qualityNumber ?? 0));
}

function renderMenu(menu: HTMLElement, single: SingleInfo | null): void {
    menu.innerHTML = '';
    if (!single || single.downloads.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'rvd-fb-reel-dl-item rvd-fb-reel-dl-muted';
        empty.textContent = 'No qualities yet';
        menu.appendChild(empty);
        return;
    }

    for (const d of sortDownloads(single.downloads)) {
        const row = document.createElement('div');
        row.className = 'rvd-fb-reel-dl-item';
        row.setAttribute('role', 'option');
        const left = document.createElement('span');
        left.textContent = d.quality;
        const tag = document.createElement('span');
        tag.className = 'rvd-fb-reel-dl-tag';
        tag.textContent = 'MP4';
        row.append(left, tag);
        row.addEventListener('click', async (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            closeMenus();
            const title = d.title ?? 'video';
            await downloadFile(CONTENT_MESSAGE_PAGE, d.url, {
                title,
                quality: d.quality,
                extension: d.format,
            });
        });
        menu.appendChild(row);
    }
}

function createUi(): { wrap: HTMLElement; btn: HTMLElement; menu: HTMLElement } {
    const wrap = document.createElement('div');
    wrap.setAttribute(ATTR, '1');
    wrap.className = 'rvd-fb-reel-dl-wrap x9f619 x1n2onr6 x1ja2u2z x78zum5 xdt5ytf x2lah0s x193iq5w xzboxd6 x14l7nz5';
    Object.assign(wrap.style, {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
    });

    const btn = document.createElement('div');
    btn.setAttribute('aria-label', 'Download');
    btn.setAttribute('role', 'button');
    btn.setAttribute('tabindex', '0');

    btn.className =
        'rvd-fb-reel-dl-btn x1i10hfl x1qjc9v5 xjbqb8w xjqpnuy xc5r6h4 xqeqjp1 x1phubyo x13fuv20 x18b5jzi x1q0q8m5 x1t7ytsu x9f619 x1ypdohk xdl72j9 x2lah0s x3ct3a4 xdj266r x14z9mp xat24cr x1lziwak x2lwn1j xeuugli xexx8yu xyri2b x18d9i69 x1c1uobl x1n2onr6 x16tdsg8 x1hl2dhg x1ja2u2z x1t137rt x1fmog5m xu25z0z x140muxe xo1y3bh x3nfvp2 x1q0g3np x87ps6o x1lku1pv x1a2a7pz x1useyqa';

    btn.innerHTML = `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 12v7m0 0-2.25-2.33M12 19l2.25-2.33M6.6 17.83C4.61 17.83 3 16.19 3 14.17 3 12.5 4.09 11.09 5.59 10.65c.06-.02.11-.08.11-.15C5.7 7.46 8.12 5 11.1 5c2.98 0 5.4 2.46 5.4 5.5 0 .06.05.1.11.1.26-.06.53-.1.79-.1 1.99 0 3.6 1.64 3.6 3.67 0 2.02-1.61 3.66-3.6 3.66" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    const menu = document.createElement('div');
    menu.className = 'rvd-fb-reel-dl-menu';
    menu.setAttribute('role', 'list');

    wrap.append(btn, menu);

    let docListener: ((e: MouseEvent) => void) | null = null;

    btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const open = wrap.classList.contains(MENU_OPEN);
        if (open) {
            wrap.classList.remove(MENU_OPEN);
            if (docListener) {
                document.removeEventListener('click', docListener);
                docListener = null;
            }
            return;
        }
        closeMenus();
        renderMenu(menu, singleInfoFromCapture(location.href));
        wrap.classList.add(MENU_OPEN);
        docListener = (evt) => {
            if (wrap.contains(evt.target as Node))
                return;
            wrap.classList.remove(MENU_OPEN);
            document.removeEventListener('click', docListener!);
            docListener = null;
        };
        document.addEventListener('click', docListener);
    });

    btn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            btn.click();
        }
        else if (e.key === 'Escape') {
            wrap.classList.remove(MENU_OPEN);
        }
    });

    return { wrap, btn, menu };
}

let ui: { wrap: HTMLElement; menu: HTMLElement } | null = null;
let mountedBar: HTMLElement | null = null;
let rafScheduled = false;
const CAPTURE_DEBOUNCE_MS = 150;
let captureDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function getUi(): { wrap: HTMLElement; menu: HTMLElement } {
    if (ui && ui.wrap.isConnected)
        return ui;
    const created = createUi();
    ui = { wrap: created.wrap, menu: created.menu };

    return ui;
}

function mountIntoBar(): void {
    if (!reelSurfaceActive())
        return;

    const single = singleInfoFromCapture(location.href);
    const bar = findBestReelActionBar();

    if (!bar || !single || single.downloads.length === 0) {
        document.querySelectorAll(`[${ATTR}]`).forEach(n => n.remove());
        ui = null;
        mountedBar = null;
        return;
    }

    ensureStyles();
    const { wrap } = getUi();

    document.querySelectorAll(`[${ATTR}]`).forEach((n) => {
        if (n !== wrap)
            n.remove();
    });

    if (mountedBar !== bar) {
        wrap.classList.remove(MENU_OPEN);
        mountedBar = bar;
    }
    if (!bar.contains(wrap))
        bar.appendChild(wrap);
}

function scheduleMount(): void {
    if (rafScheduled)
        return;
    rafScheduled = true;
    requestAnimationFrame(() => {
        rafScheduled = false;
        mountIntoBar();
    });
}

function scheduleMountDebouncedFromCapture(): void {
    if (captureDebounceTimer !== null)
        clearTimeout(captureDebounceTimer);
    captureDebounceTimer = window.setTimeout(() => {
        captureDebounceTimer = null;
        scheduleMount();
    }, CAPTURE_DEBOUNCE_MS);
}

function wireHistorySpa(): void {
    const fire = (): void => {
        closeMenus();
        mountedBar = null;
        scheduleMount();
    };

    window.addEventListener('popstate', fire);
    const { pushState, replaceState } = history;
    history.pushState = function (...args: Parameters<History['pushState']>) {
        const r = pushState.apply(this, args);
        setTimeout(fire, 50);
        return r;
    };
    history.replaceState = function (...args: Parameters<History['replaceState']>) {
        const r = replaceState.apply(this, args);
        setTimeout(fire, 50);
        return r;
    };
}

export function initFacebookReelDownloadUi(): void {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined')
        return;

    window.addEventListener(RVD_FB_CAPTURE_UPDATED_EVENT, scheduleMountDebouncedFromCapture);

    wireHistorySpa();

    const observer = new MutationObserver(() => {
        if (reelSurfaceActive())
            scheduleMount();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    window.addEventListener('scroll', () => reelSurfaceActive() && scheduleMount(), { passive: true });
    window.addEventListener('resize', () => reelSurfaceActive() && scheduleMount());

    if (reelSurfaceActive())
        scheduleMount();
}
