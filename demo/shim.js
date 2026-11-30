'use strict';
// Serves the viewer's /api/state and /api/file from data the page is given, in place of view.py.
// Demo: the parent page calls window.__demo.set({ state, files }), files by name to text, and the page redraws at once.
// Standalone: index.html?src=<url of a { state, files } JSON> loads that run itself.
(function () {
  const realFetch = window.fetch.bind(window);
  let current = null;
  let failure = null;
  let waiting = [];

  function settle() {
    for (const w of waiting.splice(0)) {
      if (current) w.resolve();
      else w.reject(failure);
    }
  }

  function ready() {
    if (current) return Promise.resolve();
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  }

  function response(status, body, type) {
    return new Response(body, { status, headers: { 'Content-Type': type + '; charset=utf-8' } });
  }

  // The page reschedules its poll() every 2 s. The state here changes only in set(), so set() calls poll()
  // and the page's own loop is dropped: otherwise every call from outside would start one more loop.
  const realSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = function (fn, ms, ...rest) {
    if (typeof fn === 'function' && fn.name === 'poll') return 0;
    return realSetTimeout(fn, ms, ...rest);
  };

  // In an iframe scrollIntoView also scrolls the page that embeds it, so a new step would pull the visitor
  // back to the frame. This keeps the scroll inside the frame: the nearest scrolling box, or the document.
  if (window.parent !== window) {
    Element.prototype.scrollIntoView = function () {
      const rect = this.getBoundingClientRect();
      for (let box = this.parentElement; box; box = box.parentElement) {
        if (!/(auto|scroll)/.test(getComputedStyle(box).overflowY) || box.scrollHeight <= box.clientHeight) continue;
        const frame = box.getBoundingClientRect();
        if (rect.top < frame.top) box.scrollTop -= frame.top - rect.top;
        else if (rect.bottom > frame.bottom) box.scrollTop += rect.bottom - frame.bottom;
        return;
      }
      const root = document.scrollingElement;
      if (!root) return;
      if (rect.top < 0) root.scrollTop += rect.top;
      else if (rect.bottom > window.innerHeight) root.scrollTop += rect.bottom - window.innerHeight;
    };
  }

  window.__demo = {
    set(data) {
      current = { state: data.state, files: data.files || {} };
      failure = null;
      // A fetch that waited for the first state belongs to a poll() already under way.
      const pending = waiting.length > 0;
      settle();
      // The page redraws open durations only on its 1-second tick, too coarse for a clock that runs faster than real time.
      if (!pending && typeof window.poll === 'function') {
        Promise.resolve(window.poll()).then(() => typeof window.tick === 'function' && window.tick());
      }
    },
  };

  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : '';
    if (url === '/api/state') {
      await ready();
      return response(200, JSON.stringify(current.state), 'application/json');
    }
    if (url.startsWith('/api/file?')) {
      await ready();
      const name = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('name');
      const files = current.files;
      return Object.prototype.hasOwnProperty.call(files, name)
        ? response(200, files[name], 'text/plain')
        : response(404, 'not found', 'text/plain');
    }
    return realFetch(input, init);
  };

  const src = new URLSearchParams(location.search).get('src');
  if (src) {
    realFetch(src, { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`${src}: ${res.status}`);
        return res.json();
      })
      .then((data) => window.__demo.set(data))
      .catch((e) => {
        failure = e;
        settle();
      });
  }
})();
