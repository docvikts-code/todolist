// TaskFlow Service Worker v1.0
const CACHE_NAME = 'taskflow-v1';
const ASSETS = ['./index.html', './manifest.json'];

// ── Install: cache core assets ──────────────────────────────────────────────
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

// ── Activate: remove old caches ─────────────────────────────────────────────
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// ── Fetch: serve from cache, fallback to network ────────────────────────────
self.addEventListener('fetch', e => {
  e.respondWith(
    caches.match(e.request).then(r => r || fetch(e.request))
  );
});

// ── Periodic check: every minute, check for upcoming tasks ──────────────────
self.addEventListener('periodicsync', e => {
  if (e.tag === 'check-tasks') {
    e.waitUntil(checkAndNotify());
  }
});

// ── Message from page: schedule alarms ──────────────────────────────────────
self.addEventListener('message', e => {
  if (e.data?.type === 'SCHEDULE_CHECK') {
    checkAndNotify();
  }
});

// ── Notification click: open app ─────────────────────────────────────────────
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      if (list.length > 0) return list[0].focus();
      return clients.openWindow('./index.html');
    })
  );
});

// ── Core: read tasks from storage and send notifications ─────────────────────
async function checkAndNotify() {
  // Read tasks via IDB (since SW has no localStorage)
  const tasks = await getTasksFromIDB();
  const now = Date.now();

  for (const task of tasks) {
    if (!task.deadline || task.done) continue;

    const timeStr = task.time || '23:59';
    const deadlineMs = new Date(`${task.deadline}T${timeStr}`).getTime();
    const diffMin = (deadlineMs - now) / 60000;

    const alerts = [
      { min: 1440, label: '24 години', key: '24h' },
      { min: 60,   label: '1 годину',  key: '1h'  },
      { min: 5,    label: '5 хвилин',  key: '5m'  },
    ];

    for (const alert of alerts) {
      const notifKey = `notif_${task.id}_${alert.key}`;
      const alreadySent = await idbGet(notifKey);

      if (diffMin <= alert.min && diffMin > alert.min - 2 && !alreadySent) {
        await self.registration.showNotification(`⏰ TaskFlow: "${task.title}"`, {
          body: `До дедлайну залишилось ${alert.label}!\n${task.deadline} о ${task.time || '23:59'}`,
          icon: './icons/icon-192.png',
          badge: './icons/icon-96.png',
          tag: notifKey,
          vibrate: [200, 100, 200],
          data: { taskId: task.id },
          actions: [
            { action: 'open', title: '📋 Відкрити' },
            { action: 'dismiss', title: 'Закрити' }
          ]
        });
        await idbSet(notifKey, true);
      }
    }
  }
}

// ── Minimal IndexedDB helpers ─────────────────────────────────────────────────
function openDB() {
  return new Promise((res, rej) => {
    const req = indexedDB.open('taskflow-sw', 1);
    req.onupgradeneeded = e => {
      e.target.result.createObjectStore('kv');
    };
    req.onsuccess = e => res(e.target.result);
    req.onerror = e => rej(e);
  });
}

async function idbGet(key) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction('kv', 'readonly');
    const req = tx.objectStore('kv').get(key);
    req.onsuccess = () => res(req.result);
    req.onerror = rej;
  });
}

async function idbSet(key, val) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(val, key);
    tx.oncomplete = res;
    tx.onerror = rej;
  });
}

async function getTasksFromIDB() {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction('kv', 'readonly');
    const req = tx.objectStore('kv').get('tasks');
    req.onsuccess = () => res(req.result || []);
    req.onerror = rej;
  });
}
