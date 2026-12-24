# bennnliu.github.io

Portfolio site, styled as a Unix manual page. Plain HTML, CSS and JavaScript with no build step.

- `index.html` holds every page and all the text.
- `css/core.css` holds the colors, layout, home page and status line. `css/pages.css` styles the other pages.
- `js/man.js` handles page switching, the blue selection bar and the keyboard keys.

To preview it, open `index.html` in a browser. To add a page, copy an `<article class="page page-sub">` block, give it a new `id` and link to it.
