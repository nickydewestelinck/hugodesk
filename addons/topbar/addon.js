// HugoDesk add-on: Top bar. Fills in the visitor's date and/or time, in their own time zone and the site's language,
// and keeps the time running. data-show: "datetime" | "date" | "time"; data-seconds: also show seconds.
(() => {
  const el = document.querySelector('.hd-topbar-datetime');
  if (!el) return;
  const show = el.dataset.show || 'datetime';
  const seconds = el.hasAttribute('data-seconds');
  let locale = el.dataset.locale || undefined;
  try { new Intl.DateTimeFormat(locale); } catch { locale = undefined; } // an unknown language code: the browser's own
  const dateFmt = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const timeFmt = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
  // <strong>day + date</strong> · time
  const dateEl = show !== 'time' && document.createElement('strong');
  const timeEl = show !== 'date' && document.createElement('span');
  el.append(...[dateEl, dateEl && timeEl && ' · ', timeEl].filter(Boolean));
  const tick = () => {
    const d = new Date();
    if (dateEl) dateEl.textContent = dateFmt.format(d);
    if (timeEl) timeEl.textContent = timeFmt.format(d);
    el.dateTime = d.toISOString();
  };
  tick();
  if (show === 'date') return;
  // Update on the next second (or minute) boundary, then keep going
  const step = seconds ? 1000 : 60000;
  setTimeout(() => { tick(); setInterval(tick, step); }, step - (Date.now() % step));
})();
