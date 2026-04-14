import type { Download } from "@/system/types";

import { Download as DownloadIcon } from "lucide-react";

import { useEffect, useState } from "react";
import { QualityBadge } from "@/app/components/ui/badge";
import VideoDownloadAction from "@/app/components/VideoDownloadAction";
import { useVideoStore } from "@/app/popup/video-store";
import { formatBytes } from "@/core/common/helpers";
import { cn, getFileSize } from "@/system/lib/utils";

interface Props {
    viewMode: "list" | "grid";
    download: Download;
}

/** Full label for visible row + native `title` (hover shows complete text when truncated). */
function downloadItemLabel(download: Download): string {
    const t = download.title?.trim();
    if (t) return t;

    const parts = [download.quality, download.format].filter(Boolean);
    if (parts.length > 0) return parts.join(" · ");

    return download.url;
}

export default function DownloadItem({ viewMode, download }: Props) {
    const downloadVideo = useVideoStore((state) => state.downloadVideo);

    const primaryLabel = downloadItemLabel(download);

    let qualityLabel = download.videoQuality?.label ?? "HD";

    if (qualityLabel === "1080") {
        qualityLabel = "HD";
    }

    const [fileSize, setFileSize] = useState<string | null>(
        download.filesize ? formatBytes(download.filesize) : null,
    );
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (fileSize !== null) {
            return;
        }

        if (download.format === "m3u8") {
            setFileSize("—");
            return;
        }

        getFileSize(download.url)
            .then((size) => {
                setFileSize(size ? formatBytes(size) : "—");
            })
            .catch((error) => {
                console.warn("Failed to get file size", { download, error });
            });
    }, []);

    async function onDownloadClick() {
        setLoading(true);
        try {
            await downloadVideo(download);

            if (download.format !== "m3u8") {
                setTimeout(setLoading, 1000, false);
            }
        }
        finally {
            setLoading(false);
        }
    }

    const titleLine = (
        <p
            title={primaryLabel}
            className="text-text-primary min-h-[1.25rem] truncate text-left text-sm font-semibold leading-snug"
        >
            {primaryLabel}
        </p>
    );

    return (
        <>
            {viewMode === "list" ? (
                <div
                    className={cn(
                        "group relative flex min-w-0 gap-3 rounded-xl border border-transparent bg-tab-bg p-3 transition-all hover:border-card-border hover:bg-secondary/60 sm:flex-row sm:items-center",
                        download.videoQuality?.label === "sd" &&
                            "border-warning bg-warning/10 hover:border-warning hover:bg-warning/20",
                    )}
                >
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                        {titleLine}
                        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="text-xs font-bold uppercase shrink-0">
                                {download.format}
                            </span>
                            <span className="text-text-secondary shrink-0 text-sm font-medium">
                                {download.quality}
                            </span>
                            <QualityBadge
                                className="uppercase"
                                text={qualityLabel}
                            />
                            <span className="text-text-secondary shrink-0 text-sm">
                                {fileSize ?? "N/A"}
                            </span>
                        </div>
                    </div>

                    <div className="flex shrink-0 justify-end sm:justify-start">
                        <VideoDownloadAction
                            Icon={DownloadIcon}
                            title="Download"
                            selected
                            loading={loading}
                            onClick={onDownloadClick}
                        />
                    </div>
                </div>
            ) : (
                <div
                    className={cn(
                        "group relative flex min-w-0 flex-col gap-2 rounded-xl border border-transparent bg-tab-bg p-3 transition-all hover:border-card-border hover:bg-secondary/60 sm:min-w-[179px]",
                        download.videoQuality?.label === "sd" &&
                            "border-warning bg-warning/10 hover:border-warning hover:bg-warning/20",
                    )}
                >
                    {titleLine}
                    <div className="flex items-center justify-between gap-2">
                        <span className="w-10 shrink-0 text-xs font-bold uppercase">
                            {download.format}
                        </span>
                        <QualityBadge
                            className="uppercase"
                            text={qualityLabel}
                        />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-text-secondary shrink-0 text-sm font-medium">
                            {download.quality}
                        </span>
                        <span className="text-text-secondary ml-auto shrink-0 text-sm">
                            {fileSize ?? "N/A"}
                        </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                        <VideoDownloadAction
                            Icon={DownloadIcon}
                            title="Download"
                            selected
                            loading={loading}
                            onClick={onDownloadClick}
                        />
                    </div>
                </div>
            )}
        </>
    );
}
