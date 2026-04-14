import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { options, userData } from '@/core/common/globals';
import baseStyles from './Base.css?inline';
import styles from './Content.css?inline';
import ContentApp from './ContentApp';
import { initFacebookVideoCapture } from './facebook-capture-store';
import { registerFacebookPageVideoInfo } from './facebook-page-info';

export function initContent() {
    initFacebookVideoCapture();
    registerFacebookPageVideoInfo();

    let mounted = false;

    async function mount() {
        if (mounted)
            return;

        mounted = true;

        const container = document.createElement('div');
        container.id = 'dmdl-root';

        // Base style has tailwind @properties that need to be in the main DOM to work
        const baseStyle = document.createElement('style');
        baseStyle.textContent = baseStyles;
        document.head.appendChild(baseStyle);

        // Using shadow DOM to avoid CSS conflicts
        const shadowRoot = container.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = styles;
        shadowRoot.appendChild(style);

        document.body.appendChild(container);

        await Promise.all([
            options.Ready,
            userData.Ready,
        ]);

        createRoot(shadowRoot).render(
            <StrictMode>
                <ContentApp />
            </StrictMode>,
        );
    }

    mount();
}
