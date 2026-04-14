import { X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import ProgressBar from '@/app/components/ProgressBar';
import Badge from '@/app/components/ui/badge';
import useDownloadsStore from './downloads-store';

export default function ActiveDownloads() {
    const [downloads, cancelDownload] = useDownloadsStore(useShallow(state => ([
        state.downloads,
        state.cancelDownload,
    ])));

    const [isOpen, setIsOpen] = useState(true);
    const [active, setActive] = useState(true);

    useMemo(() => {
        if (downloads.length > 0) {
            setIsOpen(true);
        }
    }, [downloads]);

    useMemo(() => {
        setActive(downloads.some(item => item.status.state === 'queued' || item.status.state === 'active'));
    }, [downloads]);

    return isOpen && (
        <div
            className="grid w-[400px] gap-1 rounded-lg border-2 bg-white p-4 shadow-xl transition-all duration-300 dark:bg-[#1F212A]"
        >
            <div className="flex items-center">
                <h4 className="text-[18px] font-semibold">
                    Keep this window open to continue
                </h4>
                {!active && (
                    <span
                        className="ml-auto flex h-9 w-9 cursor-pointer items-center justify-center rounded-full hover:bg-[#e5e5e5] dark:hover:bg-[#4a4a4a]"
                        onClick={() => setIsOpen(false)}
                    >
                        <X size={18} />
                    </span>
                )}
            </div>

            <div className="custom-scrollbar max-h-96 overflow-y-auto">
                {downloads.map(item => (
                    <div key={item.uuid} className="flex items-center justify-between pt-4">
                        <div className="w-[65%]">
                            <h3 className="mb-2 w-[300px] truncate whitespace-nowrap text-sm font-medium">
                                {item.title}
                            </h3>

                            <div className="flex items-center justify-between py-2 text-[13px] font-normal text-[#858585] dark:text-white">
                                <span>{item.format.toUpperCase()}</span>
                                <div className="flex items-center gap-2">
                                    {typeof item.label !== 'undefined' && (
                                        <Badge text={item.label} />
                                    )}
                                    <span>{item.quality}</span>
                                </div>

                                {item.status.state === 'queued' && (
                                    <span className="w-[70px] rounded bg-gray-200 py-[3px] text-center text-[10px] font-medium text-gray-500 dark:bg-[#1F212A]">
                                        Queued
                                    </span>
                                )}

                                {item.status.state === 'active' && (!item.status.type || item.status.type === 'downloading') && (
                                    <span className="w-[70px] rounded bg-green-100 py-[3px] text-center text-[10px] font-medium text-[#00A261] dark:bg-[#1F212A]">
                                        Downloading
                                    </span>
                                )}

                                {item.status.state === 'active' && item.status.type === 'processing' && (
                                    <span className="w-[70px] rounded bg-orange-100 py-[3px] text-center text-[10px] font-medium text-orange-500 dark:bg-[#1F212A]">
                                        Processing
                                    </span>
                                )}

                                {item.status.state === 'complete' && (
                                    <span className="w-[70px] rounded bg-blue-100 py-[3px] text-center text-[10px] font-medium text-blue-500 dark:bg-[#1F212A]">
                                        Complete
                                    </span>
                                )}

                                {item.status.state === 'canceled' && (
                                    <span className="w-[70px] rounded bg-gray-100 py-[3px] text-center text-[10px] font-medium text-gray-500 dark:bg-[#1F212A]">
                                        Canceled
                                    </span>
                                )}

                                {item.status.state === 'failed' && (
                                    <span
                                        className="w-[70px] rounded bg-red-100 py-[3px] text-center text-[10px] font-medium text-red-500 dark:bg-[#1F212A]"
                                        title={item.status.message}
                                    >
                                        Failed
                                    </span>
                                )}
                            </div>
                        </div>
                        <div className="flex items-center gap-2">
                            {item.status.state === 'active' && (
                                <ProgressBar
                                    percentage={item.status.progress ?? 0}
                                    onClose={() => cancelDownload(item.uuid)}
                                />
                            )}
                        </div>
                    </div>
                ))}
            </div>

            {/* <div className="mb-2 mt-4 flex items-center gap-2 border-t border-gray-200 pt-4 text-sm">
                <Button
                    variant="outline"
                    className="flex items-center gap-2 rounded-full bg-[#f2f2f2] hover:bg-[#E5E5E5] dark:bg-[#3a3a3a] dark:hover:bg-[#333]"
                    onClick={openDownloadsFolder}
                >
                    <FolderOpenIcon width={24} height={24} />
                    Open Downloads Folder
                </Button>
            </div> */}
        </div>
    );
}
