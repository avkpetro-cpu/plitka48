(() => {
  'use strict';

  const year = document.getElementById('current-year');
  if (year) year.textContent = String(new Date().getFullYear());

  const section = document.getElementById('works');
  const grid = document.getElementById('works-grid');
  const moreButton = document.getElementById('show-more-works');
  const workLinks = document.querySelectorAll('[data-works-link]');
  const dialog = document.getElementById('lightbox');
  const largeImage = document.getElementById('lightbox-image');
  const counter = document.getElementById('lightbox-count');
  const closeButton = document.getElementById('lightbox-close');
  const previousButton = document.getElementById('lightbox-prev');
  const nextButton = document.getElementById('lightbox-next');
  const PAGE_SIZE = 6;
  let images = [];
  let visibleCount = PAGE_SIZE;
  let activeIndex = 0;
  let lastGalleryCheck = 0;
  let loading = false;
  let focusBeforeDialog = null;

  function normalizeImages(data) {
    if (!data || !Array.isArray(data.images)) return [];
    const seen = new Set();
    return data.images.filter((item) => {
      if (!item || typeof item.src !== 'string' || !item.src.startsWith('works/')) return false;
      let filename;
      try { filename = decodeURIComponent(item.src.slice(6)); } catch { return false; }
      if (!filename || filename.startsWith('.') || /[\\/\u0000-\u001f]/.test(filename)) return false;
      if (!/\.(jpe?g|png|webp|avif)$/i.test(filename) || seen.has(item.src)) return false;
      seen.add(item.src);
      return true;
    }).map((item) => ({
      src: item.src,
      alt: typeof item.alt === 'string' && item.alt.trim() ? item.alt.trim() : 'Укладка плитки — работа Олега',
      name: typeof item.name === 'string' ? item.name : ''
    }));
  }

  async function fetchManifest(path) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch(new URL(path, document.baseURI), {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      if (!response.ok || !(response.headers.get('content-type') || '').includes('application/json')) return null;
      const data = await response.json();
      return data && Array.isArray(data.images) ? data : null;
    } catch { return null; }
    finally { clearTimeout(timeout); }
  }

  async function loadGallery() {
    if (loading) return;
    loading = true;
    try {
      let data = null;
      if (location.protocol !== 'file:') {
        const endpoints = window.__STATIC_GALLERY__
          ? ['works-manifest.json']
          : ['api/works', 'api/works.php', 'works-manifest.json'];
        for (const endpoint of endpoints) {
          data = await fetchManifest(endpoint);
          if (data !== null) break;
        }
      }
      data ??= window.__WORKS__ ?? { images: [] };
      const nextImages = normalizeImages(data);
      if (JSON.stringify(nextImages) !== JSON.stringify(images)) {
        if (dialog.open) dialog.close();
        images = nextImages;
        visibleCount = Math.max(PAGE_SIZE, Math.min(visibleCount, images.length));
        renderGallery();
      }
      lastGalleryCheck = Date.now();
    } finally { loading = false; }
  }

  function setGalleryVisibility() {
    const hasImages = images.length > 0;
    section.hidden = !hasImages;
    workLinks.forEach((link) => { link.hidden = !hasImages; });
    moreButton.hidden = !hasImages || visibleCount >= images.length;
  }

  function removeBrokenImage(src) {
    const activeSource = images[activeIndex]?.src;
    images = images.filter((item) => item.src !== src);
    if (activeSource && activeSource !== src) {
      const newIndex = images.findIndex((item) => item.src === activeSource);
      if (newIndex !== -1) activeIndex = newIndex;
    }
    renderGallery();
    if (dialog.open) updateLightbox();
  }

  function renderGallery() {
    grid.replaceChildren();
    const fragment = document.createDocumentFragment();
    images.slice(0, visibleCount).forEach((item, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'work-card';
      card.setAttribute('aria-label', `Открыть фотографию работы ${index + 1}`);
      const photo = document.createElement('img');
      photo.src = item.src;
      photo.alt = item.alt;
      photo.loading = 'lazy';
      photo.decoding = 'async';
      photo.addEventListener('error', () => removeBrokenImage(item.src), { once: true });
      const zoom = document.createElement('span');
      zoom.className = 'work-zoom';
      zoom.setAttribute('aria-hidden', 'true');
      zoom.innerHTML = '<svg class="icon"><use href="#icon-zoom"></use></svg>';
      card.append(photo, zoom);
      card.addEventListener('click', () => {
        const currentIndex = images.findIndex((entry) => entry.src === item.src);
        if (currentIndex !== -1) openLightbox(currentIndex, card);
      });
      fragment.append(card);
    });
    grid.append(fragment);
    setGalleryVisibility();
  }

  function updateLightbox() {
    if (!images.length) { dialog.close(); return; }
    activeIndex = (activeIndex + images.length) % images.length;
    const item = images[activeIndex];
    largeImage.src = item.src;
    largeImage.alt = item.alt;
    counter.textContent = `${activeIndex + 1} / ${images.length}`;
    previousButton.hidden = images.length < 2;
    nextButton.hidden = images.length < 2;
  }

  function openLightbox(index, trigger) {
    activeIndex = index;
    focusBeforeDialog = trigger;
    updateLightbox();
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
      document.body.classList.add('modal-open');
      closeButton.focus();
    } else {
      window.open(images[index].src, '_blank', 'noopener,noreferrer');
    }
  }

  moreButton.addEventListener('click', () => {
    const nextCardIndex = visibleCount;
    visibleCount += PAGE_SIZE;
    renderGallery();
    grid.children[nextCardIndex]?.focus({ preventScroll: true });
  });
  closeButton.addEventListener('click', () => dialog.close());
  previousButton.addEventListener('click', () => { activeIndex -= 1; updateLightbox(); });
  nextButton.addEventListener('click', () => { activeIndex += 1; updateLightbox(); });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.classList.contains('lightbox-stage')) dialog.close();
  });
  dialog.addEventListener('close', () => {
    document.body.classList.remove('modal-open');
    largeImage.removeAttribute('src');
    if (focusBeforeDialog?.isConnected) focusBeforeDialog.focus({ preventScroll: true });
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); activeIndex -= 1; updateLightbox(); }
    if (event.key === 'ArrowRight') { event.preventDefault(); activeIndex += 1; updateLightbox(); }
  });
  let touchStart = null;
  largeImage.addEventListener('touchstart', (event) => {
    touchStart = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
  }, { passive: true });
  largeImage.addEventListener('touchend', (event) => {
    if (!touchStart || event.changedTouches.length !== 1) return;
    const dx = event.changedTouches[0].clientX - touchStart.x;
    const dy = event.changedTouches[0].clientY - touchStart.y;
    touchStart = null;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      activeIndex += dx < 0 ? 1 : -1;
      updateLightbox();
    }
  }, { passive: true });
  largeImage.addEventListener('touchcancel', () => { touchStart = null; }, { passive: true });
  largeImage.addEventListener('error', () => {
    const src = largeImage.getAttribute('src');
    if (dialog.open && src) removeBrokenImage(src);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastGalleryCheck > 30000) loadGallery();
  });
  window.addEventListener('focus', () => {
    if (Date.now() - lastGalleryCheck > 30000) loadGallery();
  });
  setGalleryVisibility();
  loadGallery();
})();
