import type { MessagePage } from '@/system/types';

import filenamify from 'filenamify';

import { options, runtimeMessageInstance } from './globals';

async function formatFilename(title: string, quality: string) {
    await options.Ready;

    let filename: string = filenamify(title).replace(/~/g, '').trim();

    options.filenamePattern.forEach((key) => {
        if (key === 'source-website')
            filename = `${filename}-youtube`;
        if (key === 'quality')
            filename = `${filename}-${quality}`;

        if (key === 'date') {
            const date = new Date().toLocaleDateString('en-GB').replace(/\//g, '-');
            filename = `${filename}-${date}`;
        }

        if (key === 'time') {
            const time = new Date().toLocaleTimeString('en-GB');
            filename = `${filename}-${time}`;
        }
    });

    if (options.filenameCaseManagement === 'lowercase') {
        filename = filename.toLowerCase();
    }
    else if (options.filenameCaseManagement === 'uppercase') {
        filename = filename.toUpperCase();
    }

    if (options.limitFilenameCharacters) {
        filename = filename.slice(0, options.filenameCharacterLimit);
    }

    if (options.removeSpecialCharacters) {
        // Create a list of special characters
        const specialChars = ['<', '>', ':', '"', '/', '|', '?', '*'];

        // Create a regex pattern to match the special characters
        const regex = new RegExp(`[${specialChars.join('')}\]`, 'g');

        filename = filename
            .replace(regex, options.replaceSpecialCharactersWith)
            .replace(/\s{2,}/g, ' '); // Remove double spaces
    }

    return filename.trim();
}

type FilenameOptions = {
    title: string;
    quality: string;
    extension?: string;
} | {
    filename: string;
};

export async function downloadFile(page: Exclude<MessagePage, 'background'>, url: string, filenameOptions?: FilenameOptions) {
    await options.Ready;

    let filename: string | undefined;

    if (filenameOptions) {
        if ('filename' in filenameOptions) {
            filename = filenamify(filenameOptions.filename).replace(/~/g, '').trim();
        }
        else {
            const { title, quality, extension } = filenameOptions;
            filename = await formatFilename(title, quality);

            if (extension) {
                filename = `${filename}.${extension}`;
            }
        }
    }

    await runtimeMessageInstance(page).send('background', 'download', {
        url,
        filename,
        saveAs: options.saveAsDialogEnabled,
        conflictAction: options.filenameOnConflict,
    });
}
