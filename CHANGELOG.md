# Changelog

All features of HugoDesk, per version. The newest version is at the top. In HugoDesk, the version you use is shown
under **Help & about → Version**.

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

## 1.0.1 (8 December 2026)

### New
- **Tools page** add-on: a page with a card per tool (logo, title, short description, *Free* or *Paid*, a GitHub
  button and a Read me button) and the number of tools at the top. Edit the tools under **Add-ons → Tools page**.
- **Links in a new tab** add-on: the editor's **Link** button opens a dialog (address, text) with an **Open in a
  new tab** switch. Such links open in a new tab on your site and in the preview.

### Improved
- **Simpler installation**: download the zip from GitHub, unpack it and run `start-hugodesk.ps1`. When Node.js is
  missing, the start script offers to install it. The installation instructions and the Read me are rewritten
  around these steps; Hugo is listed as a requirement you install yourself.
- **Backup & restore** shows when the last backup was made, and where (Local or Azure).
- **Publishing a post** sets *Last updated* (`lastmod`) to the publish date, so the post doesn't look updated
  before it was published.

### Fixed
- **System check**: no Install button or install link for Hugo anymore; it is a requirement you install yourself.
- An install request for a program HugoDesk doesn't install no longer ends in "undefined".

### Removed
- The portable `HugoDesk.exe` and `build-portable.ps1`: use the zip and `start-hugodesk.ps1` instead.

## 1.0 (3 December 2026)

The first release of HugoDesk: a local control panel for Hugo websites that runs on your own computer, in its own
window.

### Getting started

- **Its own app window**: on Windows, HugoDesk opens in a window of its own (Microsoft Edge WebView2), with its own
  icon (on a white background) in the taskbar and no browser involved. A normal browser tab is still possible as an option.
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

- **Editor** with a compact toolbar of icon buttons (bold, a **Heading…** menu for H1–H5, lists, quotes, tables,
  links; point at an icon for its name and shortcut) and a live preview next to the text. A second row on the right
  holds the Write / Split / Preview buttons (the active view is highlighted). The Heading menu changes the level of a
  line that already is a heading, or makes it normal text again.
- **Find & Replace** in the editor (Ctrl+F / Ctrl+H): every match highlighted, *3 of 12*, previous / next, match
  case, whole words, regular expressions with `$1` in the replacement, and **Replace all** as one undo step.
- **Autosave**, and **undo / redo** that includes toolbar actions and pasted images.
- **Images by paste or drag and drop**: stored with the post, made lighter automatically, with a prompt for a
  description (alt text).
- **Code blocks** with a language picker, colours and line numbers.
- **Drafts and scheduling**, and an **SEO panel** with a checklist, a Google preview and a social media preview. The
  checklist is split into three cards you can open and close: **Needs attention** (red), **To improve** (orange) and
  **Done** (green). A check moves to the right card as soon as it changes, each one explains how to improve it or why
  it is good, link cards count as links, and a **Refresh** button runs all checks again.
- **Posts and pages lists** with Published / Drafts / Scheduled / All posts / Pages tabs, search, and publishing,
  unpublishing or deleting several posts at once.
- **Safe deleting**: deleted posts, pages and images go to a trash folder.
- **About** and **Speaking** (Beacon): your profile, experience, expertise and certifications, and your talks.
- **Speaker profiles**: buttons to your **Sessionize** and **run.events** profiles on the Speaking page, filled in
  on the Speaking screen (Beacon and the Speaking add-on); saving them changes only those settings in the config.
- **Events**, **Media** (site images and the images next to each post, with unused ones marked) and **Data files**.

### Site layout

- **Theme**: switch themes and pick a colour palette. **Add a theme** from a Git link, a ZIP file or a folder;
  things that are not a theme (such as HugoBlox kit) are refused, and leftovers can be removed.
- **Navigation menus** with drop-downs and reordering.
- **Theme settings** with readable labels and explanations instead of the setting names from the config file, and
  **Site information** (title, tagline, logo for light and dark mode, favicon) and **Author** cards.
- **Header & top bar**, **Sidebar** and **Footer** (Beacon), each on its own screen, and **Social Icons** (Beacon,
  under Site & design) for the social media icons in the top bar. The Footer screen has one list of columns (the
  site column with the site's name and description can be placed anywhere) and sets the text of the bottom line (`{year}` for the current year, Markdown links allowed).
- **Table of contents in the sidebar on every post** (Beacon, Site settings, `params.tocSidebar`): blog posts show
  only their table of contents in the sidebar. The post editor shows the switch on for those posts; switching it off
  there writes `tocSidebar = false` for just that post.

### Site add-ons (plugins)

- Extra features for any theme, without changing the theme: **Code blocks**, **Link cards**, **Images & captions**,
  **Sidebar**, **Top bar** (date and time, links, a message and social icons), **Speaking page**, **Events page**,
  **Styled boxes** (tip, note, warning and other coloured boxes in posts), **Cookie consent**, **Google AdSense** and
  **Maintenance mode**.
- **Cookie consent**: a banner that asks visitors before Google Analytics is used. Analytics is only loaded after
  *Accept*, *Reject* removes its cookies, and a *Cookie settings* button lets visitors change their choice. It can
  show your site logo on the left. Works
  with the Measurement ID from Insights → Analytics settings, which also shows whether visitors are asked.
- **Google AdSense**: an ad card in the sidebar (between Recommended and Latest posts; square by default) and ads in
  posts with the editor's **Ad** button (`{{< adsense >}}`; an In-article ad fills the width of the text), each with
  its own ad unit and shape, and optionally Auto ads. Adds the AdSense verification tag and creates `/ads.txt` from
  your publisher ID. Ads are labelled, empty ad spaces hide themselves, and with Cookie consent visitors who didn't
  accept get non-personalised ads. Its settings screen walks you through the steps in AdSense; the editor preview
  shows a dashed box where an ad will be.
- HugoDesk first checks what your theme already has, and only offers the rest. A feature that is **built into your
  theme** or **already in your site** gets buttons to where HugoDesk manages it (for Beacon: Sidebar, Header & top
  bar, Speaking, Events, Settings → Cookie banner; for any theme: the editor tools, Code highlighting style,
  Navigation menus or Theme settings), and **Edit …** opens your website's own template.
- **Share buttons & author card**: recognised when your theme or website has share and author card templates
  under its posts (`post-share.html`, `author-card.html`). Each post then gets two switches in its **Options**,
  *Share buttons under the post* and *Author card under the post* (`showShare` and `showAuthorCard`, on unless set
  to false). HugoDesk doesn't install these templates, so the add-on is only listed on websites that have them.
- **Deactivating** an add-on whose shortcode is still used (Link cards, Google AdSense) first lists those posts and
  pages (file and line) and warns that the site no longer builds without it.
- Add-ons follow your visitors' light or dark mode and use an accent colour of your choice.

### Menu and navigation

- The menu in the order you work: **Content**, **Site & design**, **Publish**, **Insights** (Google Analytics),
  **Tools** and **Help & about** at the bottom; the active add-ons with a screen get their own group.
- **Quick search** (**Ctrl+K**, or *Search…* at the top of the menu): jump to any screen, or open a post or page by
  its title.

### Publishing

- **Status**: the branch, whether you're in sync with GitHub, and every changed file.
- **Publish**: commit and push in the background, with **Check status** to follow a slow push step by step.
- **Commit history**: the last 15 commits with their ID, message and date/time; commits not pushed yet are marked.
- **GitHub Actions**: the latest workflow runs (build and deploy) with their status, also for private repositories
  through the GitHub CLI sign-in.

### Google Analytics

- **Stats** from Google Analytics 4 per page, referrer, country and device, with **Overview**, **Months**,
  **Years** and **Realtime** tabs.
- **Import** of older Google Analytics exports, and **Settings** to connect your GA4 property.
- **Google Tag Manager** (optional): a container ID under Google Analytics → Settings (and Site settings), saved at
  `params.analytics.tagManager` (Beacon) or `params.hugodesk.tagManager`. Like Analytics, the container is only
  loaded after a visitor clicks *Accept* in the cookie banner (Cookie consent add-on or Beacon's own banner), and
  its tags get the same consent: analytics yes, advertising cookies no. Templates that load Tag Manager themselves
  are flagged, as they can't be stopped by a banner.

### Tools

- **WordPress import**: posts and pages with images, tags, SEO data and old addresses.
- **Backup & restore** to a local folder and/or Azure Blob Storage.
- **Plugins**: activate and deactivate the site add-ons, and **update** them to the version in this HugoDesk with one
  click (files you changed yourself are kept).
- **Maintenance mode**: a "we'll be right back" page on your live site with one switch, in your website's own
  style (light background, white card, your logo and fonts), with a live **Preview** on its screen (Desktop / Phone)
  that follows your text and look before you save, and **Save changes** at the top of the screen (Ctrl+S), like in the
  post editor.

### Preview features

- **Social posts (Preview)**: schedule posts about your articles on X, Bluesky and LinkedIn.

### General and help

- Settings screens change **only what you edit** in the config and data files (TOML and YAML), so your comments,
  order and layout stay as they are.
- **Settings**, **Raw files** (edit the config and data files as text, checked before saving, and your website's
  own templates in `layouts/`, with a backup) and **System check**.
- **Docs**: the Read me and the Install instructions inside HugoDesk.
- **Help & about**: **Read me**, **Install instructions**, **Version**, **Changelog** (this page), **Information** about this installation, the
  **MIT License** and **Support HugoDesk** (Buy Me a Coffee). The version is also shown at the bottom of the menu.
- **Light or dark** look for HugoDesk itself (System, Light or Dark).
- HugoDesk is free and open source under the **MIT License**.
