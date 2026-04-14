import type { ActiveDownload, M3u8AddDownloadType, M3u8Mp3AddDownloadType } from '@/core/types';

import FFmpegHelper from '@addoncrop/ffmpeg-helper';
import M3u8Downloader from '@addoncrop/m3u8-downloader';

import { produce } from 'immer';
import { v4 as uuidv4 } from 'uuid';
import { create } from 'zustand';

import { CONTENT_MESSAGE_PAGE } from '@/core/constants';
import { downloadFile } from '@/core/common/functions';
import { runtimeMessageInstance } from '@/core/common/globals';

const m3u8Downloader = new M3u8Downloader({
    concurrency: 8,
    retries: 3,
});

/** UUID to abort ID Map */
const abortIds: Record<string, number> = {};
const ffmpegAbortControllers: Record<string, { abort: () => void }> = {};

interface DownloadsState {
    downloads: ActiveDownload[];

    init: () => void;

    addM3u8Download: (url: string, title: string, quality: string, qualityLabel?: string) => void;

    addM3u8Mp3Download: (url: string, title: string, length: number, bitrate: string, startTime: number | null, endTime: number | null) => void;

    updateStatus: (uuid: string, status: ActiveDownload['status']) => void;

    cancelDownload: (uuid: string) => void;

    openDownloadsFolder: () => void;
}

const useDownloadsStore = create<DownloadsState>((set, get) => ({
    downloads: [],

    init() {
        const runtimeMessage = runtimeMessageInstance(CONTENT_MESSAGE_PAGE);

        runtimeMessage.on<M3u8AddDownloadType>(
            'add m3u8 download',
            ({ url, title, quality, qualityLabel }) => {
                get().addM3u8Download(url, title, quality, qualityLabel);
            },
        );

        runtimeMessage.on<M3u8Mp3AddDownloadType>(
            'add m3u8 mp3 download',
            ({ url, title, length, bitrate, startTime, endTime }) => {
                get().addM3u8Mp3Download(url, title, length, bitrate, startTime, endTime);
            },
        );
    },

    async addM3u8Download(url, title, quality, qualityLabel) {
        const uuid = uuidv4();
        const download: ActiveDownload = {
            type: 'm3u8',
            title: title ?? document.title,
            uuid,
            format: 'mp4',
            quality: quality ?? '-',
            label: qualityLabel?.toUpperCase(),
            status: { state: 'queued' },
        };

        set(state => ({ downloads: [...state.downloads, download] }));

        const { updateStatus } = get();
        let data: ArrayBuffer;

        try {
            data = await m3u8Downloader.downloadBuffer(url, {
                uriIdentityParam: '__rvd_m3u8_download',
                onStart(abortId) {
                    abortIds[uuid] = abortId;

                    updateStatus(uuid, {
                        state: 'active',
                        type: 'downloading',
                        progress: 0,
                    });
                },
                onProgress(progress) {
                    updateStatus(uuid, {
                        state: 'active',
                        type: 'downloading',
                        progress,
                    });
                },
            });
        }
        catch (error) {
            console.error('Download failed', { error });

            updateStatus(uuid, { state: 'failed', message: (error as Error).message });
            return;
        }

        const blob = new Blob([data], { type: 'video/mp4' });
        const downloadUrl = URL.createObjectURL(blob);

        await downloadFile(CONTENT_MESSAGE_PAGE, downloadUrl, {
            title,
            quality,
            extension: 'mp4',
        });

        updateStatus(uuid, { state: 'complete' });
    },

    async addM3u8Mp3Download(url, title, length, bitrate, startTime, endTime) {
        const uuid = uuidv4();
        const download: ActiveDownload = {
            type: 'm3u8',
            title: title ?? document.title,
            uuid,
            format: 'mp3',
            quality: `${bitrate}kbps`,
            status: { state: 'queued' },
        };

        set(state => ({ downloads: [...state.downloads, download] }));

        const { updateStatus } = get();
        let audioBuffer: ArrayBuffer;

        try {
            audioBuffer = await m3u8Downloader.downloadBuffer(url, {
                uriIdentityParam: '__rvd_m3u8_download',
                onStart(abortId) {
                    abortIds[uuid] = abortId;

                    updateStatus(uuid, {
                        state: 'active',
                        type: 'downloading',
                        progress: 0,
                    });
                },
                onProgress(progress) {
                    updateStatus(uuid, {
                        state: 'active',
                        type: 'downloading',
                        progress,
                    });
                },
            });
        }
        catch (error) {
            console.error('Download failed', { error });

            updateStatus(uuid, { state: 'failed', message: (error as Error).message });
            return;
        }

        updateStatus(uuid, { state: 'active', type: 'processing' });

        const ffmpeg = new FFmpegHelper('https://helper.addoncrop.com/', 'error');

        let outputBuffer: ArrayBuffer;

        try {
            await ffmpeg.Ready;
        }
        catch (error) {
            console.error('Error initializing FFmpeg for mp3 download', error);

            updateStatus(uuid, { state: 'failed', message: String(error) });
            return;
        }

        let trim: { from: number; to: number } | undefined;

        if (startTime !== null || endTime !== null) {
            if (startTime !== null && endTime !== null) {
                trim = { from: startTime, to: endTime };
            }
            else if (startTime !== null) {
                trim = { from: startTime, to: length };
            }
            else if (endTime !== null) {
                trim = { from: 0, to: endTime };
            }
        }

        try {
            ({ outputBuffer } = await ffmpeg.run('convert-to-mp3', {
                data: {
                    audioBuffer,
                    bitrate: Number(bitrate) as 128 | 192 | 256 | 320,
                    trim,
                },
                transfer: [audioBuffer],
                onStart(abort) {
                    ffmpegAbortControllers[uuid] = { abort };
                },
                onProgress(progress) {
                    const percentage = Math.ceil(progress * 100);

                    updateStatus(uuid, {
                        state: 'active',
                        type: 'processing',
                        progress: percentage,
                    });
                },
                onLog(type, message) {
                    console.debug(`FFmpeg ${type} message for mp3 download: ${message}`);
                },
            }));
        }
        catch (error) {
            if (typeof ffmpegAbortControllers[uuid] !== 'undefined') {
                delete ffmpegAbortControllers[uuid];
                return;
            }

            console.error('Error converting to mp3 with FFmpeg', error);

            updateStatus(uuid, { state: 'failed', message: String(error) });
            return;
        }

        const blob = new Blob([outputBuffer], { type: 'audio/mp3' });
        const downloadUrl = URL.createObjectURL(blob);

        await downloadFile(CONTENT_MESSAGE_PAGE, downloadUrl, {
            title,
            quality: `${bitrate}kbps`,
            extension: 'mp3',
        });

        updateStatus(uuid, { state: 'complete' });
    },

    updateStatus(uuid, status) {
        set(produce((state: DownloadsState) => {
            const index = state.downloads.findIndex(download => download.uuid === uuid);

            if (index !== -1) {
                state.downloads[index] = { ...state.downloads[index]!, status };
            }
        }));
    },

    openDownloadsFolder() {
        runtimeMessageInstance(CONTENT_MESSAGE_PAGE).send('background', 'open downloads folder');
    },

    async cancelDownload(uuid) {
        const { downloads, updateStatus } = get();
        const download = downloads.find(d => d.uuid === uuid);
        const abortId = abortIds[uuid];

        if (!download || !abortId)
            return;

        await m3u8Downloader.cancel(abortId);

        updateStatus(uuid, { state: 'canceled' });
    },
}));

export default useDownloadsStore;
