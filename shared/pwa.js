/* Service worker plus the in-app Refresh button, shared by every app.
   Any element with [data-refresh] fetches the latest version and reloads.
   If there is no connection it says so and leaves the running app alone. */
(function () {
  'use strict';
  var sw = 'serviceWorker' in navigator && location.protocol !== 'file:' ? navigator.serviceWorker : null;
  if (sw) sw.register('sw.js', { updateViaCache: 'none' }).catch(function () {});

  var busy = false;
  function refresh(btn) {
    if (busy) return;
    busy = true;
    var label = btn.textContent;
    btn.textContent = 'Refreshing…';
    var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, 15000);
    fetch('./', { cache: 'reload', headers: { 'x-app-refresh': '1' }, signal: ctl.signal })
      .then(function (res) { if (!res.ok) throw new Error(res.status); return res.text(); })
      .then(function () {
        var update = sw ? sw.getRegistration().then(function (r) { return r && r.update(); }).catch(function () {}) : null;
        return Promise.race([update, new Promise(function (ok) { setTimeout(ok, 3000); })]);
      })
      .then(function () { location.reload(); }, function () {
        btn.textContent = 'No connection, try again';
        setTimeout(function () { btn.textContent = label; busy = false; }, 2500);
      })
      .then(function () { clearTimeout(timer); });
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-refresh]');
    if (btn) refresh(btn);
  });
})();
