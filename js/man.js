/*
 * man.js - turns the stacked document in index.html into a pager.
 *
 * Every page is an <article class="page"> that is always in the HTML. This
 * script shows one at a time, chosen by the hash in the address bar, and adds
 * the selected bar, the keyboard keys and the status line.
 *
 * Adding a page needs no change here: add the article, then link to its id.
 *
 * Contents: setup, status line, selection, routing, actions, events, start.
 */
(function () {
  'use strict';

  // ---------- Setup ----------

  const root = document.documentElement;

  const HOME = 'benjamin';
  const HELP = 'help';
  const SHELL = 'shell';

  const MISS_MAX = 24;         // longest unknown page name we print
  const BACK_TIMEOUT = 500;    // ms to wait for one history.back() before allowing another

  let activePage = null;       // the visible <article>
  let selectedLink = null;     // the <a> the blue bar is on

  // Ids of visited pages, newest last. Lets us tell a back move from a forward one.
  const stack = [];
  // Page id -> { scrollY, link }, saved when leaving a page.
  const memory = new Map();

  function byId(id) {
    return document.getElementById(id);
  }

  // The status line and the shell message are optional, so a missing element is fine.
  function setText(id, text) {
    const el = byId(id);
    if (el) el.textContent = text;
  }

  function emit(type, detail) {
    document.dispatchEvent(new CustomEvent(type, { bubbles: true, detail: detail }));
  }

  // ---------- Status line ----------

  function updateStatus() {
    const name = activePage.dataset.name;
    const section = activePage.dataset.section;
    setText('status-name', section ? name + '(' + section + ')' : name);
    setText('status-quit-label', activePage.id === HOME ? 'quit' : 'back');
    updatePosition();
  }

  function updatePosition() {
    const seen = window.scrollY + window.innerHeight;
    const total = root.scrollHeight;
    if (seen >= total - 2) {
      setText('status-pos', '(END)');
    } else {
      const percent = Math.floor(100 * seen / total);
      setText('status-pos', Math.min(99, Math.max(1, percent)) + '%');
    }
  }

  // Scroll and resize fire often; update at most once per frame.
  let positionQueued = false;
  function queuePosition() {
    if (positionQueued) return;
    positionQueued = true;
    requestAnimationFrame(function () {
      positionQueued = false;
      updatePosition();
    });
  }

  // ---------- Selection (the blue bar) ----------

  function pageLinks() {
    return Array.from(activePage.querySelectorAll('a[href]'));
  }

  function defaultLink() {
    return activePage.querySelector('a[data-default-sel]') || activePage.querySelector('a[href]');
  }

  // The bar covers the whole row when the link is in one.
  function barFor(link) {
    return link.closest('[data-row]') || link;
  }

  // The link in the active page that belongs to an element, or null.
  // Anywhere in a [data-row] counts as that row's link.
  function linkAt(el) {
    if (!(el instanceof Element) || !activePage.contains(el)) return null;
    const link = el.closest('a[href]');
    if (link) return link;
    const row = el.closest('[data-row]');
    return row && row.querySelector('a[href]');
  }

  function clearSelection() {
    if (selectedLink) barFor(selectedLink).classList.remove('is-selected');
    selectedLink = null;
  }

  function select(el) {
    const link = linkAt(el);
    if (!link || link === selectedLink) return;
    clearSelection();
    barFor(link).classList.add('is-selected');
    selectedLink = link;
    emit('man:select', { el: link });
  }

  function showSelected() {
    barFor(selectedLink).scrollIntoView({ block: 'nearest' });
  }

  // Whether any of the link's bar is in the window, above the status line.
  function onScreen(link) {
    const box = barFor(link).getBoundingClientRect();
    const status = byId('status');
    const statusHeight = status ? status.offsetHeight : 0;
    return box.bottom > 0 && box.top < window.innerHeight - statusHeight;
  }

  // j and k: move by one, stop at the ends, take focus along. When the bar is
  // off screen they pick it up from what the reader can see, or scroll a little.
  // Returns false when there was nowhere to go.
  function step(delta) {
    const links = pageLinks();
    let link = links[links.indexOf(selectedLink) + delta];
    if (selectedLink && !onScreen(selectedLink)) {
      const visible = links.filter(onScreen);
      if (!visible.length) {
        window.scrollBy(0, delta * 3 * parseFloat(getComputedStyle(document.body).lineHeight));
        return true;
      }
      link = visible[delta > 0 ? 0 : visible.length - 1];
    }
    if (!link) return false;
    select(link);
    link.focus({ preventScroll: true });
    showSelected();
    return true;
  }

  // The "next link" button: wraps round and leaves focus on the button.
  function selectNextWrapping() {
    const links = pageLinks();
    if (!links.length) return;
    select(links[(links.indexOf(selectedLink) + 1) % links.length]);
    showSelected();
  }

  // ---------- Routing ----------

  // Work out what the address bar asks for:
  //   page    the article to show
  //   target  an element inside it to jump to, or null
  //   miss    the name to print in "No manual entry for ...", or ''
  function readRoute() {
    let route = location.hash.slice(1);
    try {
      route = decodeURIComponent(route);
    } catch (e) {
      // Malformed % escape: use the text as it is.
    }
    if (route === '') return { page: byId(HOME), target: null, miss: '' };

    const cleaned = route.replace(/[^A-Za-z0-9-]/g, '');
    if (cleaned === route) {
      const el = byId(route);
      const page = el && el.closest('.page');
      if (page) return { page: page, target: el === page ? null : el, miss: '' };
    }
    if (cleaned === '') return { page: byId(HOME), target: null, miss: '' };
    return { page: byId(SHELL), target: null, miss: cleaned.slice(0, MISS_MAX) };
  }

  function showMiss(miss) {
    const box = byId('shell-miss');
    if (!box) return;
    box.hidden = miss === '';
    box.querySelectorAll('[data-miss]').forEach(function (el) {
      el.textContent = miss;
    });
  }

  // Update the stack for a visit to this page id. Returns true for a back move.
  function recordVisit(id) {
    if (stack[stack.length - 1] === id) return false;
    if (stack[stack.length - 2] === id) {
      stack.pop();
      return true;
    }
    stack.push(id);
    return false;
  }

  // How many steps back stay inside this site. It is kept in the browser's own
  // history entries, so it stays right after a reload or a jump of several pages.
  let depth = -1;
  function recordDepth() {
    const state = history.state;
    if (state && typeof state.depth === 'number') {
      depth = state.depth;
      return;
    }
    depth += 1;
    try {
      history.replaceState({ depth: depth }, '');
    } catch (e) {
      depth = stack.length - 1;    // refused in some embedded frames
    }
  }

  // Show whatever the address bar asks for. Runs once at the start and then on
  // every hash change.
  function route() {
    const wanted = readRoute();
    const page = wanted.page;
    const isFirst = activePage === null;
    const from = isFirst ? null : activePage.id;

    if (!isFirst) {
      memory.set(from, { scrollY: window.scrollY, link: selectedLink });
      if (page !== activePage) clearSelection();
    }

    const isBack = recordVisit(page.id);
    recordDepth();
    backStarted = -Infinity;
    hoveredLink = null;

    if (page.id === SHELL) showMiss(wanted.miss);
    document.querySelectorAll('.page.is-active').forEach(function (el) {
      if (el !== page) el.classList.remove('is-active');
    });
    page.classList.add('is-active');
    activePage = page;
    root.dataset.view = page.id;
    document.title = page.dataset.title;

    if (isBack) {
      // Put the reader back where they were, even if the hash has a target.
      const saved = memory.get(page.id);
      select(saved.link || defaultLink());
      window.scrollTo(0, saved.scrollY);
      if (selectedLink) selectedLink.focus({ preventScroll: true });
    } else if (wanted.target) {
      const link = wanted.target.querySelector('a[href]');
      select(link || defaultLink());
      wanted.target.scrollIntoView();
      if (link && !isFirst) link.focus({ preventScroll: true });
    } else {
      select(defaultLink());
      if (!isFirst) {
        window.scrollTo(0, 0);
        page.focus({ preventScroll: true });
      }
    }

    updateStatus();
    emit('man:route', { id: page.id, from: from });
  }

  // ---------- Actions (shared by keys, buttons and window.Man) ----------

  function go(id) {
    if (location.hash === '#' + id) {
      route();
    } else {
      location.hash = id;    // fires hashchange, which calls route()
    }
  }

  // history.back() takes a moment. A second press before it lands would go back
  // twice and could leave the site, so it is ignored.
  let backStarted = -Infinity;
  function back() {
    if (performance.now() - backStarted < BACK_TIMEOUT) return;
    if (depth > 0) {
      backStarted = performance.now();
      history.back();
    } else {
      go(HOME);
    }
  }

  // Returns false when there is nothing to do (already at the shell).
  function quit() {
    if (activePage.id === SHELL) return false;
    if (activePage.id === HOME) {
      go(SHELL);
    } else {
      back();
    }
    return true;
  }

  function help() {
    if (activePage.id === HELP) {
      back();
    } else {
      go(HELP);
    }
  }

  // Never follow a link the reader cannot see: bring it into view first.
  function open() {
    if (!selectedLink) return;
    if (onScreen(selectedLink)) {
      selectedLink.click();
    } else {
      showSelected();
    }
  }

  // ---------- Events ----------

  function onKeydown(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : document.body;
    if (target.isContentEditable || target.closest('input, textarea, select')) return;

    if (handleKey(event, target)) event.preventDefault();
  }

  // Returns true when the key did something. Every other key, including tab,
  // arrows, space, page up/down, home and end, is left to the browser.
  function handleKey(event, target) {
    switch (event.key) {
      case 'j': return step(1);
      case 'k': return step(-1);
      case 'g': window.scrollTo(0, 0); return true;
      case 'G': window.scrollTo(0, root.scrollHeight); return true;
    }

    // The keys below change page, so holding one down must not repeat it.
    if (event.repeat) return false;
    switch (event.key) {
      case 'h':
      case '?':
        help();
        return true;
      case 'q':
        return quit();
      case 'Escape':
        if (activePage.id !== HELP) return false;
        back();
        return true;
      case 'Enter':
        // A focused button, or the selected link itself, handles enter by itself.
        // If the mouse moved the bar off the focused link, the bar wins.
        if (event.shiftKey || target.closest('button')) return false;
        if (target.closest('a') && target.closest('a') === selectedLink) return false;
        open();
        return true;
    }
    return false;
  }

  function onClick(event) {
    const link = linkAt(event.target);
    if (!link) return;
    // Some browsers (Safari) do not focus a clicked link, so select it here too.
    select(link);

    const plainClick = event.button === 0 && !event.defaultPrevented &&
      !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
    const href = link.getAttribute('href');
    if (!plainClick || !href.startsWith('#')) return;

    if (withoutHash(link.href) !== withoutHash(location.href)) {
      // Inside an <iframe srcdoc> the browser resolves "#about" against the
      // outer page and would leave the site, so change the hash ourselves.
      event.preventDefault();
      go(href.slice(1));
    } else if (href === location.hash) {
      // The hash will not change, so no hashchange will fire. Route by hand,
      // once the browser has finished its own jump.
      setTimeout(route, 0);
    }
  }

  function withoutHash(url) {
    return url.split('#')[0];
  }

  // Move the bar when the mouse enters a link or row. The browser also reports
  // the mouse "entering" things that scroll under it while it is still, which
  // would undo j and k, so only real movement counts.
  let hoveredLink = null;
  let mouseX = null;
  let mouseY = null;
  function onPointermove(event) {
    if (event.pointerType !== 'mouse') return;
    if (event.clientX === mouseX && event.clientY === mouseY) return;
    mouseX = event.clientX;
    mouseY = event.clientY;

    const link = linkAt(event.target);
    if (link && link !== hoveredLink) select(link);
    hoveredLink = link;
  }

  const buttonActions = {
    next: selectNextWrapping,
    open: open,
    home: function () { go(HOME); },
    help: help,
    quit: quit
  };

  function onStatusClick(event) {
    const button = event.target.closest('[data-action]');
    const action = button && buttonActions[button.dataset.action];
    if (action) action();
  }

  // While loading, the browser jumps to the element named in the hash. For a
  // whole page that hides the top margin, so undo it.
  function onLoad() {
    const wanted = readRoute();
    if (!wanted.target && window.scrollY <= activePage.offsetTop) window.scrollTo(0, 0);
    updatePosition();
  }

  // ---------- Start ----------

  function init() {
    try {
      history.scrollRestoration = 'manual';
    } catch (e) {
      // Not allowed in some embedded frames; only scroll memory is affected.
    }

    // Focus moves to the page when it opens, so give screen readers a name to say.
    document.querySelectorAll('.page').forEach(function (el) {
      el.setAttribute('aria-label', el.dataset.name + ' manual page');
    });

    // The HTML marks one row as selected; from here on select() does that.
    document.querySelectorAll('.is-selected').forEach(function (el) {
      el.classList.remove('is-selected');
    });
    route();

    window.addEventListener('hashchange', route);
    window.addEventListener('load', onLoad);
    window.addEventListener('scroll', queuePosition, { passive: true });
    window.addEventListener('resize', queuePosition);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('click', onClick);
    document.addEventListener('focusin', function (event) {
      if (event.target.matches('a[href]')) select(event.target);
    });
    document.addEventListener('pointermove', onPointermove, { passive: true });

    const status = byId('status');
    if (status) status.addEventListener('click', onStatusClick);

    // For tests and the browser console.
    window.Man = {
      go: go,
      back: back,
      help: help,
      quit: quit,
      next: function () { step(1); },
      prev: function () { step(-1); },
      open: open,
      select: select,
      current: function () { return activePage.id; }
    };
  }

  try {
    init();
  } catch (error) {
    // Without class "js" the CSS shows every page stacked, which needs no script.
    root.classList.remove('js');
    console.error(error);
  }
})();
