import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import ActiveDownloads from './ActiveDownloads/ActiveDownloads';
import useDownloadsStore from './ActiveDownloads/downloads-store';

export default function ContentApp() {
    const [downloads, initDownloads] = useDownloadsStore(useShallow(state => [
        state.downloads,
        state.init,
    ]));

    useEffect(() => {
        initDownloads();
    }, []);

    return (
        <div className="z-999999 fixed bottom-4 right-4 dmdl-root">
            {downloads.length > 0 && <ActiveDownloads />}
        </div>
    );
}
