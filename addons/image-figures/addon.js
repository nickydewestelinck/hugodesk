// HugoDesk add-on: Images & captions. Click an image in a post to see it larger; Esc, a click or × closes it.
(() => {
  let box, img, cap, last;
  const close = () => { if (!box || box.hidden) return; box.hidden = true; document.body.style.overflow = ''; last?.focus(); };
  const open = a => {
    if (!box) {
      box = document.createElement('div');
      box.className = 'hd-lightbox'; box.hidden = true;
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Enlarged image');
      box.innerHTML = '<button type="button" class="hd-lightbox-close" aria-label="Close">×</button><figure><img alt=""><figcaption></figcaption></figure>';
      img = box.querySelector('img'); cap = box.querySelector('figcaption');
      box.addEventListener('click', e => { if (e.target === box || e.target.closest('.hd-lightbox-close')) close(); });
      document.body.append(box);
    }
    last = a;
    img.src = a.href; img.alt = a.querySelector('img')?.alt || '';
    cap.replaceChildren();
    if (a.dataset.title) { const s = document.createElement('strong'); s.textContent = a.dataset.title; cap.append(s); }
    if (a.dataset.caption) cap.append(a.dataset.caption);
    cap.hidden = !cap.childNodes.length;
    box.hidden = false; document.body.style.overflow = 'hidden';
    box.querySelector('.hd-lightbox-close').focus();
  };
  document.addEventListener('click', e => {
    const a = e.target.closest('a[data-hd-lightbox]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault(); open(a);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
})();
