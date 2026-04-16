import { initFacebookVideoCapture } from './facebook-capture-store';
import { registerFacebookPageVideoInfo } from './facebook-page-info';
import { initFacebookReelDownloadUi } from './facebook-reel-download-ui';

export function initContent(): void {
    initFacebookVideoCapture();
    registerFacebookPageVideoInfo();
    initFacebookReelDownloadUi();
}
