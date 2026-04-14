import type { MessageListener } from '@/system/types';

import { onRuntimeMessage } from '@/system/background';

export async function initBackground() {
    const messageListeners: {
        'download': MessageListener<{ url: string; filename?: string; saveAs?: boolean; conflictAction?: chrome.downloads.FilenameConflictAction }>;
        'open downloads folder': MessageListener;
    } = {
        'download': async ({ url, filename, saveAs, conflictAction }, { ok }) => {
            const options: chrome.downloads.DownloadOptions = {
                url,
                saveAs: typeof saveAs !== 'undefined' ? saveAs : false,
            };

            if (typeof filename !== 'undefined') {
                options.filename = filename;
            }

            if (conflictAction) {
                options.conflictAction = conflictAction;
            }

            const id = await chrome.downloads.download(options);
            return ok({ id });
        },

        'open downloads folder': () => {
            chrome.downloads.showDefaultFolder();
        },
    };

    onRuntimeMessage(messageListeners);
}
