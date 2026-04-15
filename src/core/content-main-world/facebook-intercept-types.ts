declare global {
    interface Window {
        __rvdFbNetIntercept?: boolean;
    }
    interface XMLHttpRequest {
        _rvdFbUrl?: string | URL;
    }
}

export interface WirePlayableRow {
    url: string;
    quality: string;
    type: "progressive";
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

export {};
