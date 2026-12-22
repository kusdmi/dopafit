// Added only to the post-processed Web export; never injected by Metro dev.
if (globalThis.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register(SHELL.worker, { scope: '/', updateViaCache: 'none' }).catch(() => {
    // An existing release remains usable if a new worker cannot be loaded.
  });
}
