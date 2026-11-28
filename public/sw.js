// Parlementer — service worker KHUSUS notifikasi push (v5.7.5).
// HANYA menangani push + klik notifikasi. SENGAJA TIDAK ADA fetch handler
// dan TIDAK ADA caching: game ini SPA hash-routing — service worker yang
// men-cache API/halaman bisa menyajikan data basi atau merusak load game.
// Registrasi dilakukan dari public/js/app.js (hanya saat pemain mengaktifkan
// notifikasi — bukan saat load halaman).
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = data.title || 'Parlementer';
  const body = data.body || '';
  const url = data.url || '/#/dashboard';
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/logo-192.png',
      badge: '/favicon.png',
      tag: data.tag || 'parlementer',
      renotify: false,
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/#/dashboard';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          try {
            const u = new URL(client.url);
            if (u.origin === self.location.origin) {
              client.navigate(url);
              return client.focus();
            }
          } catch { /* abaikan */ }
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    }),
  );
});
