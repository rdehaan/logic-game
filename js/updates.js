// New versions of the site: registers the service worker (sw.js), and shows a
// notice when it has stored a new version, with a button to load it. Until then
// the page goes on with the version it has.

export async function watch_updates(notice, button) {
  if (!('serviceWorker' in navigator)) return;
  const container = navigator.serviceWorker;
  let waiting = null;      // (the service worker of the new version)

  button.addEventListener('click', () => {
    button.disabled = true;
    if (!waiting) {        // (the new version is in use already, in another window)
      window.location.reload();
      return;
    }
    // Only when it is completely in use: in a page that loads while one service worker
    // takes over from another, Chromium sometimes never starts clingo's worker
    const worker = waiting;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') window.location.reload();
    });
    waiting.postMessage('use-new-version');
  });
  container.addEventListener('message', (e) => {
    if (e.data !== 'new-version-in-use') return;
    waiting = null;
    notice.hidden = false;
  });
  container.startMessages();

  try {
    const registration = await container.register('sw.js');
    const check = () => {
      if (!registration.waiting || !container.controller) return;
      waiting = registration.waiting;
      notice.hidden = false;
    };
    const follow = (worker) => {
      // (a worker that does not wait is in use at once: then there is nothing to choose)
      if (worker) worker.addEventListener('statechange', () => setTimeout(check, 100));
    };
    follow(registration.installing);
    registration.addEventListener('updatefound', () => follow(registration.installing));
    check();
  } catch (e) {
    console.warn('no offline use:', e);
  }
}
