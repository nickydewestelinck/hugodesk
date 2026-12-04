// HugoDesk add-on: Google AdSense. Loads AdSense only on pages with an ad (or everywhere with Auto ads), and fills
// every ad unit on the page. The publisher ID comes from <meta name="google-adsense-account"> (adsense-head.html).
// Consent: with a cookie banner on the page (the Cookie consent add-on), visitors who didn't click Accept get
// non-personalised ads. Without one, Google's own consent message (AdSense > Privacy & messaging) decides.
(() => {
  const meta = document.querySelector('meta[name="google-adsense-account"]');
  if (!meta) return;
  const client = meta.content;
  const units = document.querySelectorAll('ins.adsbygoogle:not([data-adsbygoogle-status])');
  if (!units.length && !meta.hasAttribute('data-hd-auto-ads')) return;

  const q = (window.adsbygoogle = window.adsbygoogle || []);
  if (document.getElementById('hd-cookie-consent') || document.getElementById('cookie-consent')) {
    let choice = null;
    try { choice = JSON.parse(localStorage.getItem('cookie-consent'))?.choice; } catch (e) { /* storage blocked */ }
    if (choice !== 'granted') q.requestNonPersonalizedAds = 1;
  }

  if (!window.__hdAdsLoaded && !document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]')) {
    window.__hdAdsLoaded = true;
    const s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(client);
    document.head.append(s);
  }
  units.forEach(() => q.push({}));
})();
