export const dashboardCss = String.raw`
  .dashboard-shell {
    --dash-bg: var(--ds-color-canvas);
    --dash-panel: var(--ds-color-surface);
    --dash-ink: var(--ds-color-text);
    --dash-muted: var(--ds-color-text-secondary);
    --dash-soft: var(--ds-color-surface-subtle);
    --dash-line: var(--ds-color-border);
    --dash-primary: var(--ds-color-primary);
    --dash-primary-dark: var(--ds-color-primary-hover);
    --dash-primary-soft: var(--ds-color-primary-soft);
    --dash-danger: var(--ds-color-danger);
    --dash-danger-soft: var(--ds-color-danger-soft);
    position: relative;
    display: flex;
    height: 100vh;
    height: 100dvh;
    overflow: hidden;
    color: var(--dash-ink);
    background: var(--dash-bg);
  }

  .dashboard-shell,
  .dashboard-shell * {
    box-sizing: border-box;
  }

  .dashboard-shell button,
  .dashboard-shell input {
    font: inherit;
  }

  .dashboard-auth-shell {
    align-items: center;
    justify-content: center;
    padding: clamp(1rem, 4vw, 3rem);
  }

  .dashboard-auth-main {
    width: min(100%, 25rem);
    margin: auto;
  }

  .dashboard-auth-panel {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    width: 100%;
    padding: 1.15rem;
    border: 1px solid rgba(31, 35, 48, 0.08);
    border-radius: 0.5rem;
    background: rgba(255, 255, 255, 0.92);
    box-shadow: 0 20px 60px rgba(41, 45, 66, 0.12);
    backdrop-filter: blur(18px);
  }

  .dashboard-auth-brand {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-width: 0;
  }

  .dashboard-auth-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 760;
  }

  .dashboard-auth-subtitle {
    margin: 0.12rem 0 0;
    color: var(--dash-muted);
    font-size: 0.74rem;
    font-weight: 560;
  }

  .dashboard-auth-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.25rem;
    padding: 0.25rem;
    border: 1px solid #ececf2;
    border-radius: 0.5rem;
    background: #f7f8fb;
  }

  .dashboard-auth-tab {
    display: inline-flex;
    min-width: 0;
    min-height: 2.2rem;
    align-items: center;
    justify-content: center;
    gap: 0.42rem;
    border: 0;
    border-radius: 0.38rem;
    color: #6f7585;
    background: transparent;
    font-size: 0.75rem;
    font-weight: 720;
    cursor: pointer;
    transition: 150ms ease;
  }

  .dashboard-auth-tab.is-selected {
    color: var(--dash-primary);
    background: white;
    box-shadow: 0 1px 6px rgba(31, 35, 48, 0.08);
  }

  .dashboard-auth-tab svg {
    width: 0.9rem;
    height: 0.9rem;
  }

  .dashboard-auth-form {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }

  .dashboard-auth-field {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .dashboard-auth-field span {
    color: #3d4352;
    font-size: 0.72rem;
    font-weight: 720;
  }

  .dashboard-auth-input-row {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-height: 2.75rem;
    padding: 0 0.75rem;
    border: 1px solid var(--dash-line);
    border-radius: 0.5rem;
    color: #8b91a0;
    background: #fafafe;
    transition: 150ms ease;
  }

  .dashboard-auth-input-row:focus-within {
    border-color: rgba(37, 99, 235, 0.52);
    color: var(--dash-primary);
    background: white;
    box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.08);
  }

  .dashboard-auth-input-row svg {
    width: 0.95rem;
    height: 0.95rem;
    flex: 0 0 auto;
  }

  .dashboard-auth-input-row .dashboard-input {
    padding: 0.65rem 0;
    font-size: 0.82rem;
  }

  .dashboard-auth-error {
    margin: 0;
    padding: 0.65rem 0.75rem;
    border: 1px solid #f1cbd2;
    border-radius: 0.5rem;
    color: #8f2f40;
    background: #fff4f6;
    font-size: 0.74rem;
    line-height: 1.45;
  }

  .dashboard-auth-status {
    margin: 0;
    color: var(--dash-muted);
    font-size: 0.78rem;
  }

  .dashboard-brand-mark {
    position: relative;
    display: grid;
    width: 2.35rem;
    height: 2.35rem;
    flex: 0 0 auto;
    place-items: center;
    overflow: hidden;
    border-radius: 0.5rem;
    color: white;
    background: linear-gradient(145deg, var(--ds-color-blue-500), var(--ds-color-blue-700));
    box-shadow: 0 8px 20px rgba(37, 99, 235, 0.28);
  }

  .dashboard-brand-mark::after {
    content: '';
    position: absolute;
    width: 1.2rem;
    height: 1.2rem;
    top: -0.35rem;
    right: -0.25rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.28);
  }

  .dashboard-brand-mark svg {
    width: 1.05rem;
    height: 1.05rem;
  }

  .dashboard-icon-button {
    display: inline-grid;
    width: 2.35rem;
    height: 2.35rem;
    flex: 0 0 auto;
    place-items: center;
    border: 1px solid transparent;
    border-radius: 0.5rem;
    color: #5f6678;
    background: transparent;
    cursor: pointer;
    transition: 160ms ease;
  }

  .dashboard-icon-button:hover {
    color: var(--dash-ink);
    border-color: var(--dash-line);
    background: var(--dash-soft);
  }

  .dashboard-icon-button:focus-visible,
  .dashboard-auth-tab:focus-visible,
  .dashboard-sign-out:focus-visible,
  .dashboard-settings-logout:focus-visible,
  .dashboard-settings-close:focus-visible,
  .dashboard-settings-row-action:focus-visible,
  .dashboard-settings-picker-swatch:focus-visible,
  .dashboard-page-card-body:focus-visible,
  .dashboard-page-row-body:focus-visible,
  .dashboard-page-offline-icon:focus-visible,
  .dashboard-site-heading-button:focus-visible,
  .dashboard-view-toggle-button:focus-visible,
  .dashboard-filter-chip:focus-visible,
  .dashboard-filter-reset:focus-visible,
  .dashboard-search-clear:focus-visible,
  .dashboard-title-action:focus-visible,
  .dashboard-detail-back:focus-visible,
  .dashboard-settings-button:focus-visible,
  .dashboard-button:focus-visible,
  .dashboard-submit-button:focus-visible,
  .dashboard-input:focus-visible {
    outline: 3px solid rgba(37, 99, 235, 0.2);
    outline-offset: 2px;
  }

  .dashboard-url-form {
    display: flex;
    align-items: center;
    padding: 0.34rem;
    border: 1px solid var(--dash-line);
    border-radius: 0.5rem;
    background: #fafafe;
    box-shadow: 0 1px 2px rgba(28, 32, 46, 0.03);
    transition: 160ms ease;
  }

  .dashboard-url-form:focus-within {
    border-color: rgba(37, 99, 235, 0.52);
    background: white;
    box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.08);
  }

  .dashboard-input {
    width: 100%;
    min-width: 0;
    border: 0;
    outline: 0;
    color: var(--dash-ink);
    background: transparent;
  }

  .dashboard-input::placeholder {
    color: #9ba0ae;
  }

  .dashboard-url-input {
    padding: 0.55rem 0.65rem;
    font-size: 0.82rem;
  }

  .dashboard-submit-button {
    display: inline-grid;
    width: 2.25rem;
    height: 2.25rem;
    flex: 0 0 auto;
    place-items: center;
    border: 0;
    border-radius: 0.4rem;
    color: white;
    background: var(--dash-primary);
    box-shadow: 0 6px 14px rgba(37, 99, 235, 0.24);
    cursor: pointer;
    transition: 160ms ease;
  }

  .dashboard-submit-button:hover {
    background: var(--dash-primary-dark);
    transform: translateY(-1px);
  }

  .dashboard-search {
    display: flex;
    align-items: center;
    gap: 0.62rem;
    margin-top: 0;
    padding: 0 0.75rem;
    border: 1px solid transparent;
    border-radius: 0.5rem;
    color: #8b91a0;
    background: var(--dash-soft);
    transition: 160ms ease;
  }

  .dashboard-search:focus-within {
    border-color: rgba(37, 99, 235, 0.36);
    color: var(--dash-primary);
    background: white;
  }

  .dashboard-search svg {
    width: 0.98rem;
    height: 0.98rem;
    flex: 0 0 auto;
  }

  .dashboard-search .dashboard-input {
    padding: 0.68rem 0;
    font-size: 0.8rem;
  }

  .dashboard-sync {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.48rem;
    margin: 0;
    padding: 0.65rem 0.75rem;
    border: 1px solid #ececf2;
    border-radius: 0.5rem;
    color: #777d8d;
    background: #fafafe;
    font-size: 0.68rem;
    font-weight: 600;
  }

  .dashboard-sync-state {
    display: inline-flex;
    min-width: 0;
    flex: 1;
    align-items: center;
    gap: 0.48rem;
  }

  .dashboard-sync-copy {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.12rem;
  }

  .dashboard-sync-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-sync-dot {
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 999px;
    background: #36ad78;
    box-shadow: 0 0 0 4px rgba(54, 173, 120, 0.11);
  }

  .dashboard-sync.is-busy .dashboard-sync-dot {
    background: #f5a524;
    box-shadow: 0 0 0 4px rgba(245, 165, 36, 0.12);
    animation: dashboard-pulse 1.4s ease-in-out infinite;
  }

  .dashboard-sync.is-error .dashboard-sync-dot {
    background: var(--dash-danger);
    box-shadow: 0 0 0 4px rgba(201, 54, 79, 0.1);
  }

  .dashboard-sign-out {
    display: inline-flex;
    min-height: 1.85rem;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    padding: 0 0.55rem;
    border: 1px solid transparent;
    border-radius: 0.48rem;
    color: #7d8493;
    background: transparent;
    font-size: 0.68rem;
    font-weight: 720;
    cursor: pointer;
    transition: 150ms ease;
  }

  .dashboard-sign-out:hover:not(:disabled) {
    color: #303544;
    border-color: var(--dash-line);
    background: white;
  }

  .dashboard-sign-out:disabled {
    cursor: wait;
    opacity: 0.62;
  }

  .dashboard-sign-out svg {
    width: 0.88rem;
    height: 0.88rem;
  }

  .dashboard-sign-out-error {
    margin: 0;
    color: var(--dash-danger);
    font-size: 0.68rem;
    line-height: 1.35;
  }

  .dashboard-main {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .dashboard-library-view {
    flex: 1;
    overflow-y: auto;
    padding: 0 clamp(1rem, 3.2vw, 2.75rem) 2.25rem;
  }

  .dashboard-library-view-inner {
    max-width: 78rem;
    margin: 0 auto;
  }

  .dashboard-library-hero {
    position: relative;
    z-index: 5;
    padding: 1rem 0 0.8rem;
    border-bottom: 1px solid rgba(31, 35, 48, 0.08);
  }

  .dashboard-library-topbar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .dashboard-library-brand {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 0.6rem;
  }

  .dashboard-library-brand .dashboard-brand-mark {
    width: 1.95rem;
    height: 1.95rem;
    border-radius: 0.45rem;
    box-shadow: 0 4px 12px rgba(37, 99, 235, 0.22);
  }

  .dashboard-library-brand .dashboard-brand-mark svg {
    width: 0.92rem;
    height: 0.92rem;
  }

  .dashboard-library-heading-row {
    display: flex;
    min-width: 0;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.65rem;
  }

  .dashboard-library-title {
    margin: 0;
    color: #1b1e2a;
    font-size: 1.2rem;
    font-weight: 760;
    letter-spacing: -0.01em;
    line-height: 1.15;
  }

  .dashboard-library-summary {
    margin: 0;
    color: #747b8d;
    font-size: 0.74rem;
    font-weight: 560;
    line-height: 1.3;
  }

  .dashboard-library-topbar-right {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.45rem;
  }

  .dashboard-settings-button {
    width: 2rem;
    height: 2rem;
    border-color: #e8e9f0;
    background: rgba(255, 255, 255, 0.85);
  }

  .dashboard-settings-button svg {
    width: 0.92rem;
    height: 0.92rem;
  }

  .dashboard-settings {
    position: relative;
    flex: 0 0 auto;
  }

  .dashboard-settings-scrim {
    position: fixed;
    inset: 0;
    z-index: 35;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    background: rgba(21, 32, 51, 0.18);
    cursor: default;
  }

  .dashboard-settings-window {
    position: fixed;
    top: clamp(1rem, 7vh, 4rem);
    right: clamp(1rem, 4vw, 4rem);
    z-index: 36;
    display: flex;
    width: min(34rem, calc(100vw - 2rem));
    max-height: min(44rem, calc(100dvh - 2rem));
    flex-direction: column;
    gap: 0.85rem;
    overflow: hidden;
    padding: 0.9rem;
    border: 1px solid #e5e7ef;
    border-radius: 0.5rem;
    background: white;
    box-shadow: 0 24px 70px rgba(31, 35, 48, 0.2);
  }

  .dashboard-settings-window-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    padding-bottom: 0.75rem;
    border-bottom: 1px solid #ececf2;
  }

  .dashboard-settings-window-title {
    margin: 0;
    color: #242837;
    font-size: 1rem;
    font-weight: 760;
    letter-spacing: 0;
  }

  .dashboard-settings-window-subtitle {
    margin: 0.18rem 0 0;
    color: #858b9a;
    font-size: 0.7rem;
    font-weight: 650;
  }

  .dashboard-settings-close {
    width: 2rem;
    height: 2rem;
  }

  .dashboard-settings-account,
  .dashboard-settings-colors {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }

  .dashboard-settings-account {
    padding-bottom: 0.75rem;
    border-bottom: 1px solid #ececf2;
  }

  .dashboard-settings-user {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 0.55rem;
    padding: 0.25rem 0.1rem;
    color: #5d6475;
  }

  .dashboard-settings-user svg {
    width: 0.95rem;
    height: 0.95rem;
    flex: 0 0 auto;
  }

  .dashboard-settings-label,
  .dashboard-settings-value {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-settings-label {
    color: #8b91a0;
    font-size: 0.66rem;
    font-weight: 700;
  }

  .dashboard-settings-value {
    margin-top: 0.12rem;
    color: #272b38;
    font-size: 0.76rem;
    font-weight: 700;
  }

  .dashboard-settings-logout {
    width: 100%;
    min-height: 2.1rem;
    border-color: #ececf2;
    background: #fafafe;
  }

  .dashboard-settings-error {
    margin: 0;
    padding: 0.55rem 0.6rem;
    border: 1px solid #f1cbd2;
    border-radius: 0.45rem;
    color: #8f2f40;
    background: #fff4f6;
    font-size: 0.68rem;
    line-height: 1.35;
  }

  .dashboard-settings-section-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .dashboard-settings-section-heading h3 {
    margin: 0;
    color: #303544;
    font-size: 0.82rem;
    font-weight: 760;
    letter-spacing: 0;
  }

  .dashboard-settings-section-heading span {
    display: inline-grid;
    min-width: 1.45rem;
    height: 1.45rem;
    place-items: center;
    padding: 0 0.42rem;
    border-radius: 999px;
    color: var(--dash-primary);
    background: var(--dash-primary-soft);
    font-size: 0.66rem;
    font-weight: 760;
  }

  .dashboard-settings-color-list {
    display: flex;
    max-height: 12.4rem;
    min-height: 2.6rem;
    flex-direction: column;
    gap: 0.42rem;
    overflow-y: auto;
    padding-right: 0.1rem;
  }

  .dashboard-settings-muted {
    margin: 0;
    padding: 0.7rem;
    border: 1px dashed #dfe3ed;
    border-radius: 0.5rem;
    color: #7d8493;
    background: #fafafe;
    font-size: 0.72rem;
  }

  .dashboard-settings-color-row {
    display: grid;
    grid-template-columns: 1.8rem minmax(0, 1fr) 2rem 2rem;
    gap: 0.48rem;
    align-items: center;
    padding: 0.45rem;
    border: 1px solid #ececf2;
    border-radius: 0.5rem;
    background: #fafafe;
  }

  .dashboard-settings-color-swatch {
    width: 1.45rem;
    height: 1.45rem;
    border: 1px solid rgba(31, 35, 48, 0.16);
    border-radius: 0.42rem;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.58);
  }

  .dashboard-settings-color-copy {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 0.1rem;
  }

  .dashboard-settings-color-name,
  .dashboard-settings-color-hex {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-settings-color-name {
    color: #303544;
    font-size: 0.74rem;
    font-weight: 750;
  }

  .dashboard-settings-color-hex {
    color: #858b9a;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 0.66rem;
  }

  .dashboard-settings-row-action {
    width: 2rem;
    height: 2rem;
    color: #6f7585;
    background: white;
    border-color: #e8e9f0;
  }

  .dashboard-settings-row-action svg {
    width: 0.82rem;
    height: 0.82rem;
  }

  .dashboard-settings-row-action:disabled {
    cursor: not-allowed;
    opacity: 0.44;
  }

  .dashboard-settings-color-form {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding-top: 0.1rem;
  }

  .dashboard-settings-picker-grid {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 0.38rem;
  }

  .dashboard-settings-picker-swatch {
    display: grid;
    aspect-ratio: 1;
    min-width: 0;
    place-items: center;
    border: 1px solid rgba(31, 35, 48, 0.14);
    border-radius: 0.45rem;
    color: #202636;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.46);
    cursor: pointer;
    transition: 150ms ease;
  }

  .dashboard-settings-picker-swatch:hover {
    transform: translateY(-1px);
    box-shadow: 0 6px 14px rgba(31, 35, 48, 0.12), inset 0 0 0 1px rgba(255, 255, 255, 0.52);
  }

  .dashboard-settings-picker-swatch.is-selected {
    border-color: var(--dash-primary);
    box-shadow: 0 0 0 2px white, 0 0 0 4px rgba(37, 99, 235, 0.32);
  }

  .dashboard-settings-picker-swatch svg {
    width: 0.85rem;
    height: 0.85rem;
    filter: drop-shadow(0 1px 0 rgba(255, 255, 255, 0.58));
  }

  .dashboard-settings-color-fields {
    display: grid;
    grid-template-columns: minmax(0, 0.72fr) minmax(0, 1fr);
    gap: 0.65rem;
  }

  .dashboard-settings-field {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 0.38rem;
  }

  .dashboard-settings-field > span:first-child {
    color: #5f6678;
    font-size: 0.68rem;
    font-weight: 740;
  }

  .dashboard-settings-hex-row {
    display: grid;
    grid-template-columns: 2.35rem minmax(0, 1fr);
    gap: 0.45rem;
    align-items: center;
  }

  .dashboard-settings-native-color {
    width: 2.35rem;
    height: 2.35rem;
    padding: 0.16rem;
    border: 1px solid #e5e7ef;
    border-radius: 0.5rem;
    background: white;
    cursor: pointer;
  }

  .dashboard-settings-native-color::-webkit-color-swatch-wrapper {
    padding: 0;
  }

  .dashboard-settings-native-color::-webkit-color-swatch {
    border: 0;
    border-radius: 0.34rem;
  }

  .dashboard-settings-hex-input,
  .dashboard-settings-text-input {
    min-height: 2.35rem;
    padding: 0 0.65rem;
    border: 1px solid #e5e7ef;
    border-radius: 0.5rem;
    background: #fafafe;
    font-size: 0.76rem;
  }

  .dashboard-settings-hex-input {
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  }

  .dashboard-settings-hex-input:focus,
  .dashboard-settings-text-input:focus {
    border-color: rgba(37, 99, 235, 0.52);
    background: white;
    box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.08);
  }

  .dashboard-settings-hex-input[aria-invalid="true"] {
    border-color: #f1cbd2;
    background: #fff4f6;
  }

  .dashboard-settings-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.45rem;
  }

  .dashboard-library-controls {
    display: grid;
    grid-template-columns: minmax(14rem, 1.1fr) minmax(13rem, 1fr) auto;
    gap: 0.5rem;
    align-items: center;
    margin-top: 0.7rem;
  }

  .dashboard-library-url-form {
    min-height: 2.25rem;
    padding: 0.2rem 0.22rem 0.2rem 0.35rem;
  }

  .dashboard-library-url-form .dashboard-url-input {
    padding: 0.3rem 0.4rem;
    font-size: 0.78rem;
  }

  .dashboard-library-url-form .dashboard-submit-button {
    width: 1.8rem;
    height: 1.8rem;
    border-radius: 0.36rem;
    box-shadow: 0 3px 8px rgba(37, 99, 235, 0.22);
  }

  .dashboard-library-search {
    min-height: 2.25rem;
    gap: 0.45rem;
    padding: 0 0.55rem;
    background: #fafafe;
    border-color: var(--dash-line);
  }

  .dashboard-library-search svg {
    width: 0.86rem;
    height: 0.86rem;
  }

  .dashboard-library-search .dashboard-input {
    padding: 0.42rem 0;
    font-size: 0.78rem;
  }

  .dashboard-search-clear {
    display: inline-grid;
    width: 1.35rem;
    height: 1.35rem;
    flex: 0 0 auto;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 999px;
    color: #858b9a;
    background: transparent;
    cursor: pointer;
    transition: 140ms ease;
  }

  .dashboard-search-clear:hover {
    color: var(--dash-ink);
    background: #eceef5;
  }

  .dashboard-search-clear svg {
    width: 0.78rem;
    height: 0.78rem;
  }

  .dashboard-library-sync {
    min-height: 2rem;
    padding: 0.25rem 0.58rem;
    border-radius: 999px;
    font-size: 0.67rem;
    justify-content: center;
    white-space: nowrap;
  }

  .dashboard-library-toolbar-actions {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.4rem;
  }

  .dashboard-control-select {
    flex: 0 0 auto;
  }

  .dashboard-select-trigger {
    display: inline-flex;
    align-items: center;
    gap: 0.34rem;
    white-space: nowrap;
    font-size: 0.74rem;
    font-weight: 640;
  }

  .dashboard-select-trigger svg {
    width: 0.8rem;
    height: 0.8rem;
    color: #7d8493;
    flex: 0 0 auto;
  }

  .dashboard-select-prefix {
    color: #858b9a;
    font-weight: 560;
  }

  .dashboard-view-toggle {
    display: inline-flex;
    align-items: center;
    padding: 0.16rem;
    border: 1px solid #e5e7ef;
    border-radius: 0.46rem;
    background: #f4f5fa;
  }

  .dashboard-view-toggle-button {
    display: inline-grid;
    width: 1.85rem;
    height: 1.85rem;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 0.34rem;
    color: #767d8e;
    background: transparent;
    cursor: pointer;
    transition: 140ms ease;
  }

  .dashboard-view-toggle-button:hover {
    color: var(--dash-ink);
  }

  .dashboard-view-toggle-button.is-active {
    color: var(--dash-primary);
    background: white;
    box-shadow: 0 1px 3px rgba(31, 35, 48, 0.1);
  }

  .dashboard-view-toggle-button svg {
    width: 0.88rem;
    height: 0.88rem;
  }

  .dashboard-library-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.34rem;
    margin-top: 0.55rem;
  }

  .dashboard-filter-chip {
    display: inline-flex;
    height: 1.62rem;
    align-items: center;
    gap: 0.3rem;
    padding: 0 0.52rem;
    border: 1px solid #e6e8f0;
    border-radius: 999px;
    color: #5d6475;
    background: rgba(255, 255, 255, 0.82);
    font-size: 0.68rem;
    font-weight: 630;
    cursor: pointer;
    transition: 140ms ease;
  }

  .dashboard-filter-chip:hover {
    border-color: rgba(37, 99, 235, 0.3);
    color: var(--dash-ink);
    background: white;
  }

  .dashboard-filter-chip.is-active {
    border-color: rgba(37, 99, 235, 0.42);
    color: var(--dash-primary);
    background: var(--dash-primary-soft);
  }

  .dashboard-filter-chip svg {
    width: 0.74rem;
    height: 0.74rem;
    flex: 0 0 auto;
  }

  .dashboard-filter-chip-count {
    color: #858b9a;
    font-size: 0.64rem;
    font-weight: 700;
  }

  .dashboard-filter-chip.is-active .dashboard-filter-chip-count {
    color: var(--dash-primary);
  }

  .dashboard-filter-divider {
    width: 1px;
    height: 0.95rem;
    margin: 0 0.12rem;
    background: #e2e5ee;
  }

  .dashboard-filter-color-swatch {
    width: 0.58rem;
    height: 0.58rem;
    flex: 0 0 auto;
    border-radius: 999px;
    border: 1px solid rgba(31, 35, 48, 0.22);
  }

  .dashboard-filter-reset {
    display: inline-flex;
    height: 1.62rem;
    align-items: center;
    gap: 0.22rem;
    padding: 0 0.48rem;
    border: 0;
    border-radius: 999px;
    color: #7d8493;
    background: transparent;
    font-size: 0.67rem;
    font-weight: 680;
    cursor: pointer;
    transition: 140ms ease;
  }

  .dashboard-filter-reset:hover {
    color: var(--dash-danger);
    background: var(--dash-danger-soft);
  }

  .dashboard-filter-reset svg {
    width: 0.74rem;
    height: 0.74rem;
  }

  .dashboard-page-groups {
    display: flex;
    flex-direction: column;
    gap: 0.95rem;
    padding: 0.9rem 0 0;
  }

  .dashboard-site-section {
    display: flex;
    flex-direction: column;
    gap: 0.42rem;
  }

  .dashboard-site-heading-button {
    display: flex;
    width: 100%;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.26rem 0.36rem;
    border: 0;
    border-radius: 0.4rem;
    color: inherit;
    background: transparent;
    cursor: pointer;
    text-align: left;
    transition: 140ms ease;
  }

  .dashboard-site-heading-button:hover {
    background: rgba(31, 35, 48, 0.04);
  }

  .dashboard-site-label {
    display: inline-flex;
    min-width: 0;
    align-items: center;
    gap: 0.4rem;
  }

  .dashboard-site-chevron {
    display: inline-grid;
    width: 1rem;
    height: 1rem;
    flex: 0 0 auto;
    place-items: center;
    color: #8b91a0;
  }

  .dashboard-site-chevron svg {
    width: 0.82rem;
    height: 0.82rem;
  }

  .dashboard-site-logo {
    display: grid;
    width: 1.15rem;
    height: 1.15rem;
    flex: 0 0 auto;
    place-items: center;
    border: 1px solid #e8e9f0;
    border-radius: 0.3rem;
    background: white;
    object-fit: contain;
  }

  .dashboard-site-logo-fallback {
    color: #7d8493;
    background: #fafafe;
  }

  .dashboard-site-logo-fallback svg {
    width: 0.66rem;
    height: 0.66rem;
  }

  .dashboard-site-title {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    color: #353a49;
    font-size: 0.79rem;
    font-weight: 740;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-site-count {
    flex: 0 0 auto;
    color: #878d9c;
    font-size: 0.66rem;
    font-weight: 640;
    font-variant-numeric: tabular-nums;
  }

  .dashboard-page-count-badge {
    display: inline-flex;
    min-width: 1.45rem;
    height: 1.32rem;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    padding: 0 0.36rem;
    border-radius: 999px;
    color: var(--dash-primary);
    background: var(--dash-primary-soft);
    font-size: 0.66rem;
    font-weight: 740;
    font-variant-numeric: tabular-nums;
  }

  .dashboard-page-color-dots {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.22rem;
  }

  .dashboard-page-color-dot {
    width: 0.46rem;
    height: 0.46rem;
    border-radius: 999px;
    border: 1px solid rgba(31, 35, 48, 0.2);
  }

  .dashboard-page-offline-icon {
    display: inline-grid;
    width: 1.65rem;
    height: 1.65rem;
    flex: 0 0 auto;
    place-items: center;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 0.38rem;
    color: #878d9c;
    background: transparent;
    cursor: pointer;
    transition: 140ms ease;
  }

  .dashboard-page-offline-icon:hover:not(:disabled) {
    color: var(--dash-primary);
    border-color: rgba(37, 99, 235, 0.24);
    background: var(--dash-primary-soft);
  }

  .dashboard-page-offline-icon.is-offline {
    color: var(--ds-color-success);
    background: var(--ds-color-success-soft);
  }

  .dashboard-page-offline-icon.is-offline:hover:not(:disabled) {
    color: #14532d;
    border-color: rgba(21, 128, 61, 0.36);
  }

  .dashboard-page-offline-icon:disabled {
    cursor: wait;
    opacity: 0.55;
  }

  .dashboard-page-offline-icon svg {
    width: 0.84rem;
    height: 0.84rem;
  }

  .dashboard-page-list {
    display: flex;
    flex-direction: column;
    border: 1px solid #e8e9f0;
    border-radius: 0.5rem;
    background: rgba(255, 255, 255, 0.92);
    box-shadow: 0 1px 2px rgba(28, 32, 46, 0.03);
    overflow: hidden;
  }

  .dashboard-page-row {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 0.25rem;
    padding-right: 0.45rem;
    transition: 140ms ease;
  }

  .dashboard-page-row + .dashboard-page-row {
    border-top: 1px solid #f0f1f6;
  }

  .dashboard-page-row:hover {
    background: #f8faff;
  }

  .dashboard-page-row-body {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: center;
    gap: 0.55rem;
    padding: 0.5rem 0.45rem 0.5rem 0.7rem;
    border: 0;
    color: inherit;
    background: transparent;
    cursor: pointer;
    text-align: left;
  }

  .dashboard-page-row-icon {
    display: inline-grid;
    width: 1.25rem;
    height: 1.25rem;
    flex: 0 0 auto;
    place-items: center;
    border-radius: 0.3rem;
    color: #7d8493;
    background: #f3f5fa;
  }

  .dashboard-page-row-icon svg {
    width: 0.74rem;
    height: 0.74rem;
  }

  .dashboard-page-row-logo {
    width: 0.95rem;
    height: 0.95rem;
    object-fit: contain;
  }

  .dashboard-page-row-copy {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: baseline;
    gap: 0.55rem;
  }

  .dashboard-page-row-title {
    min-width: 0;
    flex: 0 1 auto;
    overflow: hidden;
    color: #242837;
    font-size: 0.8rem;
    font-weight: 680;
    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-page-row-url {
    min-width: 0;
    flex: 1 1 8rem;
    overflow: hidden;
    color: #8b91a0;
    font-size: 0.7rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-page-row-meta {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.5rem;
  }

  .dashboard-page-row-note-badge {
    display: inline-grid;
    width: 1.32rem;
    height: 1.32rem;
    place-items: center;
    border-radius: 0.32rem;
    color: #6b7285;
    background: #f2f4f9;
  }

  .dashboard-page-row-note-badge svg {
    width: 0.72rem;
    height: 0.72rem;
  }

  .dashboard-page-row-date {
    min-width: 4.1rem;
    color: #8b91a0;
    font-size: 0.68rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  .dashboard-page-row-actions {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
  }

  .dashboard-page-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(15.5rem, 1fr));
    gap: 0.55rem;
  }

  .dashboard-page-card {
    display: flex;
    width: 100%;
    min-width: 0;
    flex-direction: column;
    align-items: stretch;
    gap: 0.38rem;
    padding: 0.62rem 0.72rem;
    border: 1px solid #e8e9f0;
    border-radius: 0.5rem;
    color: var(--dash-ink);
    background: rgba(255, 255, 255, 0.9);
    box-shadow: 0 1px 2px rgba(28, 32, 46, 0.03);
    cursor: default;
    text-align: left;
    transition: 150ms ease;
  }

  .dashboard-page-card:hover {
    border-color: rgba(37, 99, 235, 0.26);
    background: white;
    box-shadow: 0 6px 16px rgba(31, 35, 48, 0.07);
    transform: translateY(-1px);
  }

  .dashboard-page-card-body {
    display: flex;
    flex: 1;
    width: 100%;
    min-width: 0;
    flex-direction: column;
    align-items: stretch;
    gap: 0.28rem;
    padding: 0;
    border: 0;
    border-radius: 0.32rem;
    color: inherit;
    background: transparent;
    cursor: pointer;
    text-align: left;
  }

  .dashboard-page-card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.45rem;
  }

  .dashboard-page-card-heading {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: flex-start;
    gap: 0.4rem;
  }

  .dashboard-page-card-icon {
    display: grid;
    width: 1.25rem;
    height: 1.25rem;
    margin-top: 0.04rem;
    flex: 0 0 auto;
    place-items: center;
    border-radius: 0.3rem;
    color: #7d8493;
    background: #f3f5fa;
  }

  .dashboard-page-card-icon svg {
    width: 0.72rem;
    height: 0.72rem;
  }

  .dashboard-page-card-logo {
    width: 0.95rem;
    height: 0.95rem;
    object-fit: contain;
  }

  .dashboard-page-card-title {
    display: -webkit-box;
    min-width: 0;
    overflow: hidden;
    color: #242837;
    font-size: 0.81rem;
    font-weight: 700;
    line-height: 1.28;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }

  .dashboard-page-card-url {
    overflow: hidden;
    color: #858b9a;
    font-size: 0.69rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-page-card-note {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 0.3rem;
    margin-top: 0.05rem;
    color: #5f6678;
    font-size: 0.69rem;
    line-height: 1.3;
  }

  .dashboard-page-card-note svg {
    width: 0.7rem;
    height: 0.7rem;
    flex: 0 0 auto;
    color: #8b91a0;
  }

  .dashboard-page-card-note span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-page-card-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: auto;
    padding-top: 0.2rem;
    border-top: 1px solid #f2f3f8;
  }

  .dashboard-page-card-footer-meta {
    display: inline-flex;
    min-width: 0;
    align-items: center;
    gap: 0.45rem;
  }

  .dashboard-page-card-date {
    display: inline-flex;
    min-width: 0;
    align-items: center;
    gap: 0.3rem;
    overflow: hidden;
    color: #8b91a0;
    font-size: 0.66rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-page-card-date svg {
    width: 0.72rem;
    height: 0.72rem;
    flex: 0 0 auto;
  }

  .dashboard-detail-back {
    display: inline-flex;
    min-height: 2.1rem;
    align-items: center;
    justify-content: center;
    gap: 0.42rem;
    margin: 0 0 1rem;
    padding: 0.4rem 0.62rem;
    border: 1px solid #e5e7ef;
    border-radius: 0.5rem;
    color: #606778;
    background: rgba(255, 255, 255, 0.82);
    font-size: 0.72rem;
    font-weight: 720;
    cursor: pointer;
    transition: 150ms ease;
  }

  .dashboard-detail-back:hover {
    color: var(--dash-primary);
    border-color: rgba(37, 99, 235, 0.22);
    background: white;
  }

  .dashboard-detail-back svg {
    width: 0.82rem;
    height: 0.82rem;
  }

  .dashboard-page-hero {
    position: relative;
    z-index: 2;
    padding: 1.35rem clamp(1.25rem, 3.5vw, 3rem) 1.15rem;
    border-bottom: 1px solid rgba(31, 35, 48, 0.07);
    background: rgba(255, 255, 255, 0.75);
    backdrop-filter: blur(18px);
  }

  .dashboard-page-hero-inner {
    max-width: 68rem;
    margin: 0 auto;
  }

  .dashboard-eyebrow-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.75rem;
  }

  .dashboard-eyebrow {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0;
    color: var(--dash-primary);
    font-size: 0.67rem;
    font-weight: 790;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }

  .dashboard-eyebrow svg {
    width: 0.8rem;
    height: 0.8rem;
  }

  .dashboard-hero-layout {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 2rem;
  }

  .dashboard-hero-copy {
    min-width: 0;
    flex: 1;
  }

  .dashboard-hero-title-row {
    display: flex;
    min-width: 0;
    align-items: flex-start;
    gap: 0.75rem;
  }

  .dashboard-hero-logo {
    display: grid;
    width: 2.4rem;
    height: 2.4rem;
    flex: 0 0 auto;
    margin-top: 0.05rem;
    place-items: center;
    border: 1px solid #e8e9f0;
    border-radius: 0.5rem;
    background: white;
    object-fit: contain;
  }

  .dashboard-hero-logo-fallback {
    color: var(--dash-primary);
    background: var(--dash-primary-soft);
  }

  .dashboard-hero-logo-fallback svg {
    width: 1.05rem;
    height: 1.05rem;
  }

  .dashboard-hero-title {
    margin: 0;
    min-width: 0;
    flex: 0 1 auto;
    overflow-wrap: anywhere;
    color: #1b1e2a;
    font-size: 2.15rem;
    font-weight: 770;
    letter-spacing: 0;
    line-height: 1.08;
  }

  .dashboard-hero-title-wrap {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: flex-start;
    gap: 0.45rem;
  }

  .dashboard-title-edit-button {
    width: 2rem;
    height: 2rem;
    margin-top: 0.08rem;
    border-color: #e8e9f0;
    background: rgba(255, 255, 255, 0.78);
  }

  .dashboard-title-edit-button svg {
    width: 0.88rem;
    height: 0.88rem;
  }

  .dashboard-title-edit-form {
    display: grid;
    width: min(100%, 44rem);
    min-width: 0;
    grid-template-columns: minmax(0, 1fr) 2.35rem 2.35rem;
    gap: 0.45rem;
    align-items: center;
  }

  .dashboard-title-input {
    min-width: 0;
    min-height: 2.55rem;
    padding: 0 0.75rem;
    border: 1px solid var(--dash-line);
    border-radius: 0.5rem;
    background: white;
    font-size: 1rem;
    font-weight: 680;
    box-shadow: 0 1px 2px rgba(28, 32, 46, 0.03);
  }

  .dashboard-title-input:focus {
    border-color: rgba(37, 99, 235, 0.52);
    box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.08);
  }

  .dashboard-title-action {
    display: inline-grid;
    width: 2.35rem;
    height: 2.35rem;
    place-items: center;
    border: 1px solid #e8e9f0;
    border-radius: 0.5rem;
    color: #5f6678;
    background: white;
    cursor: pointer;
    transition: 160ms ease;
  }

  .dashboard-title-action:hover:not(:disabled) {
    color: var(--dash-primary);
    border-color: rgba(37, 99, 235, 0.24);
    background: var(--dash-primary-soft);
  }

  .dashboard-title-action:disabled {
    cursor: wait;
    opacity: 0.58;
  }

  .dashboard-title-action svg {
    width: 0.92rem;
    height: 0.92rem;
  }

  .dashboard-hero-url {
    display: flex;
    align-items: center;
    gap: 0.42rem;
    margin: 0.72rem 0 0;
    overflow: hidden;
    color: #7c8292;
    font-size: 0.76rem;
    cursor: pointer;
  }

  .dashboard-hero-url svg {
    width: 0.85rem;
    height: 0.85rem;
    flex: 0 0 auto;
    color: #9a9faf;
  }

  .dashboard-hero-url span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dashboard-meta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.55rem;
    margin-top: 1.15rem;
  }

  .dashboard-meta-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.38rem;
    padding: 0.4rem 0.62rem;
    border: 1px solid #e8e9f0;
    border-radius: 999px;
    color: #6f7585;
    background: rgba(250, 250, 253, 0.86);
    font-size: 0.68rem;
    font-weight: 620;
  }

  .dashboard-meta-chip svg {
    width: 0.78rem;
    height: 0.78rem;
    color: #8d92a0;
  }

  .dashboard-hero-actions {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.55rem;
  }

  .dashboard-button {
    display: inline-flex;
    min-height: 2.55rem;
    align-items: center;
    justify-content: center;
    gap: 0.48rem;
    padding: 0.65rem 0.9rem;
    border: 1px solid transparent;
    border-radius: 0.5rem;
    font-size: 0.72rem;
    font-weight: 720;
    cursor: pointer;
    transition: 160ms ease;
  }

  .dashboard-button svg {
    width: 0.9rem;
    height: 0.9rem;
  }

  .dashboard-button-primary {
    color: white;
    background: var(--dash-primary);
    box-shadow: 0 8px 20px rgba(37, 99, 235, 0.22);
  }

  .dashboard-button-primary:hover {
    background: var(--dash-primary-dark);
    box-shadow: 0 10px 24px rgba(37, 99, 235, 0.28);
    transform: translateY(-1px);
  }

  .dashboard-button-secondary {
    color: #5f6678;
    border-color: #e5e7ef;
    background: white;
  }

  .dashboard-button-secondary:hover:not(:disabled) {
    color: #303544;
    border-color: #d9deea;
    background: #fafafe;
  }

  .dashboard-meta-chip-offline {
    color: var(--ds-color-success);
    border-color: rgba(21, 128, 61, 0.22);
    background: var(--ds-color-success-soft);
  }

  .dashboard-meta-chip-offline svg {
    color: var(--ds-color-success);
  }

  .dashboard-button-offline-active {
    color: var(--ds-color-success);
    border-color: rgba(21, 128, 61, 0.26);
    background: var(--ds-color-success-soft);
  }

  .dashboard-button-offline-active:hover:not(:disabled) {
    color: #14532d;
    border-color: rgba(21, 128, 61, 0.42);
    background: #dcfce7;
  }

  .dashboard-button-danger {
    color: #9e3245;
    border-color: #f2dce0;
    background: var(--dash-danger-soft);
  }

  .dashboard-button-danger:hover:not(:disabled) {
    color: white;
    border-color: var(--dash-danger);
    background: var(--dash-danger);
  }

  .dashboard-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .dashboard-content {
    flex: 1;
    overflow-y: auto;
    padding: 1.6rem clamp(1rem, 4vw, 4rem) 3rem;
  }

  .dashboard-content-inner {
    max-width: 68rem;
    margin: 0 auto;
  }

  .dashboard-content-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin: 0 0 1rem;
  }

  .dashboard-content-title {
    margin: 0;
    font-size: 0.93rem;
    font-weight: 740;
    letter-spacing: 0;
  }

  .dashboard-content-description {
    margin: 0.2rem 0 0;
    color: #858b9a;
    font-size: 0.7rem;
  }

  .dashboard-result-count {
    padding: 0.34rem 0.55rem;
    border-radius: 999px;
    color: #686f80;
    background: #e9eaf0;
    font-size: 0.66rem;
    font-weight: 740;
  }

  .dashboard-content .annotation-list-container {
    padding: 0 !important;
    overflow: visible !important;
  }

  .dashboard-empty {
    flex: 1;
    display: grid;
    place-items: center;
    overflow-y: auto;
    padding: 2rem;
  }

  .dashboard-empty-card {
    width: min(100%, 34rem);
    padding: clamp(1.5rem, 5vw, 3rem);
    border: 1px solid rgba(37, 99, 235, 0.12);
    border-radius: 0.5rem;
    background: rgba(255, 255, 255, 0.78);
    box-shadow: 0 24px 70px rgba(45, 48, 67, 0.08);
    backdrop-filter: blur(18px);
    text-align: center;
  }

  .dashboard-empty-visual {
    position: relative;
    display: grid;
    width: 4.8rem;
    height: 4.8rem;
    margin: 0 auto 1.3rem;
    place-items: center;
    border-radius: 0.5rem;
    color: white;
    background: linear-gradient(145deg, var(--ds-color-blue-500), var(--ds-color-blue-700));
    box-shadow: 0 16px 34px rgba(37, 99, 235, 0.28);
    transform: rotate(-3deg);
  }

  .dashboard-empty-visual svg {
    width: 1.7rem;
    height: 1.7rem;
  }

  .dashboard-empty-visual::before,
  .dashboard-empty-visual::after {
    content: '';
    position: absolute;
    z-index: -1;
    width: 100%;
    height: 100%;
    border-radius: inherit;
    border: 1px solid rgba(37, 99, 235, 0.16);
    background: white;
  }

  .dashboard-empty-visual::before {
    transform: translate(0.5rem, 0.45rem) rotate(6deg);
  }

  .dashboard-empty-visual::after {
    transform: translate(-0.42rem, 0.65rem) rotate(-7deg);
  }

  .dashboard-empty-title {
    margin: 0;
    color: #242735;
    font-size: 1.4rem;
    font-weight: 760;
    letter-spacing: 0;
  }

  .dashboard-empty-description {
    max-width: 26rem;
    margin: 0.65rem auto 0;
    color: #7c8292;
    font-size: 0.82rem;
    line-height: 1.65;
  }

  .dashboard-empty-actions {
    display: flex;
    justify-content: center;
    margin-top: 1rem;
  }

  .dashboard-error {
    position: fixed;
    top: 1rem;
    right: 1rem;
    z-index: 100;
    max-width: min(26rem, calc(100vw - 2rem));
    padding: 0.8rem 1rem;
    border: 1px solid #f1cbd2;
    border-radius: 0.85rem;
    color: #8f2f40;
    background: rgba(255, 244, 246, 0.96);
    box-shadow: 0 12px 30px rgba(84, 27, 38, 0.12);
    font-size: 0.76rem;
    line-height: 1.5;
  }

  @keyframes dashboard-pulse {
    0%, 100% { opacity: 0.55; transform: scale(0.9); }
    50% { opacity: 1; transform: scale(1.12); }
  }

  @media (max-width: 980px) {
    .dashboard-library-controls {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }

    .dashboard-library-toolbar-actions {
      grid-column: 1 / -1;
      flex-wrap: wrap;
      justify-content: space-between;
    }
  }

  @media (max-width: 760px) {
    .dashboard-library-view {
      padding: 0 0.85rem 1.75rem;
    }

    .dashboard-library-hero {
      padding: 0.85rem 0 0.7rem;
    }

    .dashboard-library-topbar {
      align-items: center;
      gap: 0.55rem;
    }

    .dashboard-library-brand {
      gap: 0.5rem;
    }

    .dashboard-library-title {
      font-size: 1.08rem;
    }

    .dashboard-settings-window {
      top: 1rem;
      right: 1rem;
      left: 1rem;
      width: auto;
      max-height: calc(100dvh - 2rem);
      overflow-y: auto;
    }

    .dashboard-settings-picker-grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .dashboard-settings-color-fields {
      grid-template-columns: minmax(0, 1fr);
    }

    .dashboard-settings-actions {
      flex-wrap: wrap;
    }

    .dashboard-settings-actions .dashboard-button {
      flex: 1;
    }

    .dashboard-library-controls {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.45rem;
      margin-top: 0.6rem;
    }

    .dashboard-library-toolbar-actions {
      grid-column: auto;
      flex-wrap: wrap;
      justify-content: flex-start;
    }

    .dashboard-page-groups {
      gap: 0.85rem;
      padding-top: 0.75rem;
    }

    .dashboard-page-grid {
      grid-template-columns: minmax(0, 1fr);
    }

    .dashboard-page-row-copy {
      flex-direction: column;
      align-items: stretch;
      gap: 0.08rem;
    }

    .dashboard-page-row-url {
      flex: 0 1 auto;
    }

    .dashboard-page-row-date {
      min-width: auto;
    }

    .dashboard-page-color-dots {
      display: none;
    }

    .dashboard-page-hero {
      padding: 1.5rem 1rem 1.25rem;
    }

    .dashboard-hero-layout {
      align-items: stretch;
      flex-direction: column;
      gap: 1.25rem;
    }

    .dashboard-hero-actions {
      width: 100%;
      flex-wrap: wrap;
    }

    .dashboard-hero-actions .dashboard-button-primary {
      flex: 1;
    }

    .dashboard-hero-title {
      font-size: 1.65rem;
    }

    .dashboard-content {
      padding: 1.25rem 0.85rem 2rem;
    }

    .dashboard-empty {
      padding: 1rem;
    }

    .dashboard-empty-card {
      border-radius: 0.5rem;
    }

  }

  @media (prefers-reduced-motion: reduce) {
    .dashboard-shell *,
    .dashboard-shell *::before,
    .dashboard-shell *::after {
      scroll-behavior: auto !important;
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
  }
`;
