# Changelog

All features of HugoDesk, per version. The newest version is at the top. In HugoDesk, the version you use is shown
under **About HugoDesk → Version**.

<!--
  For a new version: copy the block below to just under this comment, fill it in, and set the same version in
  package.json ("version": "1.1.0" is shown as 1.1). Group the changes under New, Improved and Fixed.

  ## 1.1 (date)

  ### New
  - …

  ### Improved
  - …

  ### Fixed
  - …
-->

## Unreleased

### New
- **Google AdSense** add-on: an ad card in the sidebar (between Recommended and Latest posts), ads in posts with
  the editor's **Ad** button (`{{< adsense >}}`, also as an In-article ad) and optionally Auto ads. Adds the AdSense
  verification tag and creates `/ads.txt` from your publisher ID. Ads are labelled, empty ad spaces hide themselves,
  and with the Cookie consent add-on visitors who didn't accept get non-personalised ads.
  Different ad units and shapes for the sidebar (square by default) and for posts (In-article: the full width of
  the text), with step-by-step AdSense instructions on its settings screen and a dashed ad box in the editor preview.

### Improved
- **Version in the menu**: HugoDesk's version (for example *HugoDesk v1.0*) is shown at the bottom of the menu;
  click it for **About HugoDesk → Version**.
- **Plugins: already in your site**: an add-on your website has its own version of now links to where HugoDesk
  manages it (the same screens as for a theme's built-in version, or Theme settings), plus **Edit …** to open your
  own template (`layouts/…`) in **Raw files**, which can now edit the website's `.html` templates (with a backup).
- **Plugins: built into your theme**: an add-on your theme already has now links to where HugoDesk manages the
  theme's own version (for Beacon: Sidebar, Header & top bar, Speaking, Events, Settings → Cookie banner; for any
  theme: the editor tools, Code highlighting style, Navigation menus or Theme settings), instead of only saying
  "use the theme's own options".
- **Sidebar** add-on: has a place for the Google AdSense ad between Recommended and Latest posts.
- **Deactivating an add-on with a shortcode** (Link cards, Google AdSense): HugoDesk first lists the posts and
  pages that still use the shortcode (file and line) and warns that the site no longer builds without it, so you
  can cancel and remove it there first.

## 1.0 (3 December 2026)

The first release of HugoDesk: a local control panel for Hugo websites that runs on your own computer, in its own
window.

### Getting started

- **Its own app window**: on Windows, HugoDesk opens in a window of its own (Microsoft Edge WebView2), with its own
  icon in the taskbar and no browser involved. A normal browser tab is still possible as an option.
- **Portable version for Windows**: `HugoDesk.exe` in a folder with everything it needs, including Node.js. Nothing
  to install; the folder can live on a USB stick or in OneDrive, and keeps its settings in `data\`.
- **System check**: before you choose a website, HugoDesk checks the software it needs (Node.js, Hugo, Git, the
  GitHub CLI…), shows each in green or red, and installs what is missing with one click (winget on Windows, Homebrew
  on macOS).
- **Welcome screen**: pick your website folder, or click one of the Hugo websites HugoDesk finds for you. HugoDesk
  remembers it for next time.
- **Several websites**: switch between websites from the website name under the logo, open a recent one, or forget
  them all with *Clear website info*.
- **Presets**: HugoDesk recognises the Beacon theme automatically and then shows its own screens (About, Speaking,
  Events, Header & top bar, Sidebar, Footer).

### Dashboard

- Post and page counts, recent posts, quick actions and building the site.
- **Live preview**: a small, live version of your site (desktop or mobile) that updates as you save.
- **Top bar** on every screen, with a **Publish** button and a red notice while maintenance mode is on.
- **Preview bar** at the bottom: start and stop the Hugo preview and open it in the browser.

### Writing and site content

- **Editor** with a toolbar (bold, headings, lists, quotes, tables, links) and a live preview next to the text.
- **Autosave**, and **undo / redo** that includes toolbar actions and pasted images.
- **Images by paste or drag and drop**: stored with the post, made lighter automatically, with a prompt for a
  description (alt text).
- **Code blocks** with a language picker, colours and line numbers.
- **Drafts and scheduling**, and an **SEO panel** with a checklist, a Google preview and a social media preview.
- **Posts and pages lists** with Published / Drafts / Scheduled / All posts / Pages tabs, search, and publishing,
  unpublishing or deleting several posts at once.
- **Safe deleting**: deleted posts, pages and images go to a trash folder.
- **About** and **Speaking** (Beacon): your profile, experience, expertise and certifications, and your talks.
- **Events**, **Media** (site images and the images next to each post, with unused ones marked) and **Data files**.

### Site layout

- **Theme**: switch themes and pick a colour palette. **Add a theme** from a Git link, a ZIP file or a folder;
  things that are not a theme (such as HugoBlox kit) are refused, and leftovers can be removed.
- **Navigation menus** with drop-downs and reordering.
- **Theme settings** with readable labels and explanations instead of the setting names from the config file, and
  **Site information** (title, tagline, logo for light and dark mode, favicon) and **Author** cards.
- **Header & top bar**, **Sidebar** and **Footer** (Beacon), each on its own screen.

### Site add-ons (plugins)

- Extra features for any theme, without changing the theme: **Code blocks**, **Link cards**, **Images & captions**,
  **Sidebar**, **Top bar** (date and time, links, a message and social icons), **Speaking page**, **Events page**,
  **Styled boxes** (tip, note, warning and other coloured boxes in posts), **Cookie consent** and **Maintenance mode**.
- **Cookie consent**: a banner that asks visitors before Google Analytics is used. Analytics is only loaded after
  *Accept*, *Reject* removes its cookies, and a *Cookie settings* button lets visitors change their choice. It can
  show your site logo on the left. Works
  with the Measurement ID from Google Analytics → Settings, which also shows whether visitors are asked.
- HugoDesk first checks what your theme already has, and only offers the rest.
- Add-ons follow your visitors' light or dark mode and use an accent colour of your choice.

### Publishing

- **Status**: the branch, whether you're in sync with GitHub, and every changed file.
- **Publish**: commit and push in the background, with **Check status** to follow a slow push step by step.
- **Commit history**: every commit with its ID, message and date/time; commits not pushed yet are marked.
- **GitHub Actions**: the latest workflow runs (build and deploy) with their status, also for private repositories
  through the GitHub CLI sign-in.

### Google Analytics

- **Stats** from Google Analytics 4 per page, referrer, country and device, with **Overview**, **Months**,
  **Years** and **Realtime** tabs.
- **Import** of older Google Analytics exports, and **Settings** to connect your GA4 property.

### Tools

- **WordPress import**: posts and pages with images, tags, SEO data and old addresses.
- **Backup & restore** to a local folder and/or Azure Blob Storage.
- **Plugins**: activate and deactivate the site add-ons.
- **Maintenance mode**: a "we'll be right back" page on your live site with one switch, in your website's own
  style (light background, white card, your logo and fonts).

### Preview features

- **Social posts (Preview)**: schedule posts about your articles on X, Bluesky and LinkedIn.

### General and help

- **Settings**, **Raw files** (edit the config and data files as text, checked before saving) and **System check**.
- **Docs**: the Read me and the Install instructions inside HugoDesk.
- **About HugoDesk**: **Version**, **Changelog** (this page), **Information** about this installation, the
  **MIT License** and **Support HugoDesk** (Buy Me a Coffee).
- **Light or dark** look and an accent colour for HugoDesk itself.
- HugoDesk is free and open source under the **MIT License**.
