import type {
    ExtensionOptions as BaseExtensionOptions,
    UserData as BaseUserData,
} from '@/system/types';

export interface ExtensionOptions extends BaseExtensionOptions {
    // Define options specific to this module
}

export interface UserData extends BaseUserData {
    // Define user data specific to this module
}

/**
 * Message types
 */
export interface M3u8Mp3AddDownloadType {
    url: string;
    title: string;
    bitrate: string;
    length: number;
    startTime: number | null;
    endTime: number | null;
}
