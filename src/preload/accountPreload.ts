/**
 * Non-intrusive preload for isolated social platform WebContentsViews.
 * Intentionally avoids mutating window prototypes, WebSocket, or fetch so
 * Zalo, Facebook, Instagram, LinkedIn, and Telegram treat the session as 100% genuine Chrome.
 */

function requestPersistentStorageQuietly(): void {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persisted().then((alreadyPersisted) => {
        if (!alreadyPersisted) {
          navigator.storage.persist().catch(() => {});
        }
      }).catch(() => {});
    }
  } catch {
    // Ignore on opaque origins
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', requestPersistentStorageQuietly, { once: true });
} else {
  requestPersistentStorageQuietly();
}
