// Separate from index.html because the content policy blocks inline scripts.
// Cache-busting loader: some CDNs (e.g. Cloudflare's browser-cache TTL) override no-cache headers,
// so local files get a per-load version and visitors always see the latest refresh.
(function () {
  var v = Date.now();
  var files = ['https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js', 'theme.js?v=' + v, 'data.js?v=' + v, 'app.js?v=' + v];
  (function next(i) {
    if (i >= files.length) return;
    var s = document.createElement('script');
    s.src = files[i];
    s.onload = s.onerror = function () { next(i + 1); };
    document.body.appendChild(s);
  })(0);
})();
