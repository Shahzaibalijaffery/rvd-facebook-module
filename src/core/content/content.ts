import { initFacebookVideoCapture } from './facebook-capture-store';
import { registerFacebookPageVideoInfo } from './facebook-page-info';

export function initContent(): void {
    initFacebookVideoCapture();
    registerFacebookPageVideoInfo();
}
