// Online only. Access and eligibility are always decided by the server.
// No background queue or cache fallback for tickets, personal data or admission writes.
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
