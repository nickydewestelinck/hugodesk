// HugoDesk add-on: Sidebar. Highlights the section you are reading in a sidebar table of contents.
(() => {
  const links = [...document.querySelectorAll('.hd-toc a[href^="#"]')];
  if (!links.length) return;
  const byId = new Map(links.map(a => [decodeURIComponent(a.hash.slice(1)), a]));
  const heads = [...byId.keys()].map(id => document.getElementById(id)).filter(Boolean);
  if (!heads.length) return;
  let ticking = false;
  const mark = () => {
    ticking = false;
    let cur = heads[0];
    for (const h of heads) { if (h.getBoundingClientRect().top < 140) cur = h; else break; }
    links.forEach(a => a.classList.toggle('active', a === byId.get(cur.id)));
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(mark); } }, { passive: true });
  mark();
  // Phones: the table of contents starts closed (it is above the text there)
  if (matchMedia('(max-width: 960px)').matches) document.querySelectorAll('.hd-sidebar-toc details').forEach(d => d.open = false);
})();
