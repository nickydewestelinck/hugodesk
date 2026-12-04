// HugoDesk add-on: Cookie consent + Google Analytics. Analytics is loaded only after the visitor clicks Accept
// ("basic" Google Consent Mode: nothing from Google before that). The choice is kept for 12 months in this browser.
// Reject (also later, under Cookie settings) removes the _ga cookies again.
(() => {
  const box = document.getElementById('hd-cookie-consent');
  if (!box) return;
  const KEY = 'cookie-consent';
  const MAX_AGE = 365 * 24 * 60 * 60 * 1000; // ask again after 12 months
  const gaId = box.dataset.ga;
  const settingsBtn = document.querySelector('.hd-cookie-settings');

  const loadAnalytics = () => {
    if (!gaId || window.__gaLoaded) return;
    window.__gaLoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    // Analytics only: no advertising storage or personalisation
    window.gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    window.gtag('js', new Date());
    window.gtag('config', gaId);
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(gaId);
    document.head.append(s);
  };

  // Remove the Google Analytics cookies (_ga, _ga_XXXX) on this domain and its parent domains
  const clearAnalyticsCookies = () => {
    const parts = location.hostname.split('.');
    const domains = [''];
    for (let i = 0; i < parts.length - 1; i++) domains.push('; domain=.' + parts.slice(i).join('.'));
    document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(n => /^_ga/.test(n)).forEach(name => {
      domains.forEach(d => { document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' + d; });
    });
  };

  const read = () => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY));
      if (v && (v.choice === 'granted' || v.choice === 'denied') && Date.now() - v.time < MAX_AGE) return v.choice;
    } catch (e) { /* storage blocked */ }
    return null;
  };

  const show = () => {
    box.hidden = false;
    if (settingsBtn) settingsBtn.hidden = true;
    box.querySelector('[data-consent="granted"]').focus({ preventScroll: true });
  };
  const hide = () => {
    box.hidden = true;
    if (settingsBtn) settingsBtn.hidden = false;
  };

  const choose = choice => {
    const wasLoaded = window.__gaLoaded;
    try { localStorage.setItem(KEY, JSON.stringify({ choice, time: Date.now() })); } catch (e) { /* storage blocked */ }
    hide();
    if (choice === 'granted') loadAnalytics();
    else {
      clearAnalyticsCookies();
      if (wasLoaded) location.reload(); // fully unload the Analytics script
    }
  };

  box.querySelectorAll('[data-consent]').forEach(b => b.addEventListener('click', () => choose(b.dataset.consent)));
  // "Cookie settings": the small button, any element with data-cookie-settings, or a link to #cookie-settings
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-cookie-settings], a[href$="#cookie-settings"]');
    if (!t) return;
    e.preventDefault();
    show();
  });
  if (location.hash === '#cookie-settings') show();

  const saved = read();
  if (saved === 'granted') loadAnalytics();
  if (saved === null) show(); else hide();
})();
