/**
 * MAIN-world entry (manifest `content_scripts` + `world: "MAIN"`).
 */
import { installRvdFacebookIntercept } from "./facebook-intercept-main-world";

export function initContentMainWorld(): void {
    installRvdFacebookIntercept();
}
