# HugoDesk: installation instructions and reference

A local, browser-based CMS for **any Hugo site**. HugoDesk runs on your own computer, opens in its own window and
edits the same files you would edit by hand: the site config, the Markdown files in `content/`, the files in
`data/` and the images in `static/`. There is no database and no hosting. Your site stays a normal Hugo site
that you build and publish however you already do.

With **add-ons**, HugoDesk also gives plain themes extra features (a sidebar, a top bar, Speaking and Events
pages, link cards, nicer code blocks, maintenance mode) without changing the theme itself.

![HugoDesk](public/img/hugodesk-logo-color.png)

> New to HugoDesk? The [README](README.md) explains what it is and what it can do, without the technical details.

## Contents

1. [Quick start](#quick-start)
2. [Prerequisites](#prerequisites)
3. [Install and start HugoDesk](#install-and-start-hugodesk)
4. [A tour of the screens](#a-tour-of-the-screens)
5. [Writing posts](#writing-posts)
6. [Add-ons: extra features for your theme](#add-ons-extra-features-for-your-theme)
7. [Publishing your site](#publishing-your-site)
8. [Settings file (`hugodesk.json`)](#settings-file-hugodeskjson)
9. [How HugoDesk treats your files](#how-hugodesk-treats-your-files)
10. [Making it fit your theme](#making-it-fit-your-theme)
11. [Optional integrations](#optional-integrations)
12. [Files HugoDesk creates](#files-hugodesk-creates)
13. [Security](#security) · [Limitations](#limitations) · [Updating](#updating-hugodesk) · [Troubleshooting](#troubleshooting)
14. [Appendix: creating a Hugo site](#appendix-creating-a-hugo-site)

---

## Quick start

You need a Hugo website and a Windows PC. No terminal, no commands:

1. **Download HugoDesk.** Open [github.com/nickydewestelinck/hugodesk](https://github.com/nickydewestelinck/hugodesk),
   click the green **Code** button → **Download ZIP**. (Or use this direct link:
   [hugodesk-main.zip](https://github.com/nickydewestelinck/hugodesk/archive/refs/heads/main.zip).)
2. **Unpack it.** Right-click the zip → **Extract All…**. Put the unpacked folder next to your website's folder.
3. **Start it.** In the unpacked folder (open `hugodesk-main` until you see `start-hugodesk.ps1`), right-click **`start-hugodesk.ps1`** → **Run with PowerShell**.

The first start takes a minute or two. HugoDesk gets what it needs:

- **Node.js** (the engine HugoDesk runs on). If it isn't on your PC, the start script asks *Install Node.js (LTS) now?*.
  Press Enter, and allow the installation when Windows asks.
- **Its own parts**: installed by the start script, nothing to do.
- **Hugo and Git**: HugoDesk opens with a **system check** that shows what is missing, with an **Install** button
  for each.

Then choose your website's folder on the welcome screen, and you're ready. From now on, step 3 is all you do to
start HugoDesk; it opens your website straight away.

On macOS or Linux? See [Start it on macOS or Linux](#start-it-on-macos-or-linux).

---

## Prerequisites

### 1. Software on your computer

You don't have to install these yourself first: HugoDesk offers to install them (on Windows with winget, which is
part of Windows 10 and 11; on macOS with Homebrew).

| Software | Needed for | Installed by |
|---|---|---|
| **Node.js 20 or newer** | Running HugoDesk | The start script, on the first start (Windows) |
| **Hugo**, *extended* edition, **0.146 or newer** | The preview, the build button, image optimisation and **add-ons** | The system check's **Install** button |
| **Git** (optional) | The Publish screen (commit & push), maintenance mode, social posts | The system check's **Install** button |

The **system check** is the first screen when HugoDesk starts without a website: every program above (plus the
GitHub CLI, Go and, on Windows, the WebView2 Runtime) in green when it is installed or red when it is missing.
Find it again later under **Tools → System check**.

Rather install them yourself? Get them from [nodejs.org](https://nodejs.org/) (the LTS version),
[gohugo.io/installation](https://gohugo.io/installation/) and [git-scm.com](https://git-scm.com/).

HugoDesk works on Windows, macOS and Linux.

### 2. A Hugo site

HugoDesk edits an **existing** Hugo site: a folder with a config file (`hugo.toml`, `hugo.yaml`, `hugo.json`,
or `config.toml` / `.yaml` / `.json`, in the folder itself or in `config/_default/`), a `content/` folder and a
theme. It does not create a site from scratch yet.

**No site yet?** Someone who set up a Hugo site for you can hand you its folder. Or make one yourself with a few
Hugo commands: see [Appendix: creating a Hugo site](#appendix-creating-a-hugo-site).

**Your site is ready for HugoDesk when**

- [ ] the folder has a config file (`hugo.toml` or similar) with a `theme` that exists in `themes/<name>/`;
- [ ] you know which folder in `content/` holds your posts (usually `posts/`; set it in `params.mainSections`).

When something is wrong with the site, HugoDesk's preview shows Hugo's error message (**Show preview log** on the
dashboard).

> Themes loaded as **Hugo Modules** (`module.imports` instead of `theme = "…"`) work for editing, but the
> Theme screen and the add-on detection need the theme in `themes/`. See [Limitations](#limitations).

---

## Install and start HugoDesk

### 1. Download and unpack HugoDesk

On [github.com/nickydewestelinck/hugodesk](https://github.com/nickydewestelinck/hugodesk), click **Code** →
**Download ZIP**, then right-click the zip → **Extract All…**. Windows makes a folder `hugodesk-main` with
another `hugodesk-main` folder inside: that inner folder is HugoDesk (it holds `start-hugodesk.ps1`). Move it where
you want it (see below); you may rename it to `hugodesk`.

Where to put it:

- **Next to your site (recommended).** Keeps HugoDesk, its backups and its secrets out of your site's Git repository.
  ```
  my-projects/
    hugodesk/        ← this folder
    my-hugo-site/    ← your site
  ```
  HugoDesk's welcome screen then lists your site by itself.
- **Inside your site**, as a subfolder such as `my-hugo-site/hugodesk/`. HugoDesk then finds the site by itself
  (the folder above it). Add `hugodesk/` to your site's `.gitignore`.

### 2. Start it

Right-click **`start-hugodesk.ps1`** → **Run with PowerShell**. (Double-clicking a `.ps1` file opens it in Notepad
instead; that's Windows' default.) A console window opens next to HugoDesk; leave it open. The script:

- checks **Node.js** and offers to install it when it is missing or older than version 20 (with winget; Windows may
  ask for permission);
- installs HugoDesk's packages on the first start;
- doesn't ask anything else: **HugoDesk itself** opens the website you used last time. On the very first start (or
  when that folder is gone) it shows a **welcome screen**: choose the website folder in File Explorer, open a recent
  website, or one of the Hugo websites it finds next to the HugoDesk folder;
- **picks free ports**: when another program already uses port 4321 (or the preview port 1313), it uses the next
  free one and tells you;
- opens HugoDesk **in its own app window** as soon as it's ready: titled *HugoDesk | Your local CMS*, with the
  HugoDesk icon (on a white background, so it shows on light and dark taskbars) in the taskbar and no tabs or address bar (see [The app window (WebView2)](#the-app-window-webview2)).
  **Closing the window stops HugoDesk** and its Hugo preview. The console window shows the server's messages;
  Ctrl+C there also stops everything;
- if HugoDesk is already running, it only brings up its window.

Windows won't run the script? See [Troubleshooting](#troubleshooting).

Choose the site directly when starting, or how HugoDesk opens (in a PowerShell window in the HugoDesk folder):

```powershell
.\start-hugodesk.ps1 -Site "C:\Projects\my-hugo-site"             # this time
.\start-hugodesk.ps1 -Site ..\my-hugo-site -Remember              # and remember it
.\start-hugodesk.ps1 -Browser                                     # a browser tab instead of the app window
.\start-hugodesk.ps1 -EdgeWindow                                  # an Edge/Chrome app window instead of WebView2
```

#### The app window (WebView2)

On Windows, HugoDesk's window is a normal desktop window with **Microsoft Edge WebView2** inside: the same
engine as Edge, but no browser is opened. The window is made by `hugodesk-window.ps1`, which the start script runs
for you.

- **What it needs.** The *WebView2 Runtime*, which is part of Windows 11 and of up-to-date Windows 10. On the
  **first start**, the start script downloads the WebView2 SDK files it uses (about 10 MB, Microsoft's official
  `Microsoft.Web.WebView2` package from nuget.org, a fixed version checked against its SHA-256 fingerprint) into
  `%LOCALAPPDATA%\HugoDesk\webview2-sdk`. After that, no internet connection is needed for the window.
- **Links.** HugoDesk itself stays in the window. Links to other websites, *View* on a post and the Hugo preview
  open in your **default browser**.
- **What it remembers.** Its size and position (`%LOCALAPPDATA%\HugoDesk\window.json`) and HugoDesk's own
  settings such as light/dark (`%LOCALAPPDATA%\HugoDesk\webview2-data`). Coming from an
  older HugoDesk that used an Edge app window? Those settings start fresh once.
- **When it can't be used** (no WebView2 Runtime, the download is blocked, …) the start script tells you why in
  the console and opens an **Edge or Chrome window in app mode** instead (its own profile in
  `%LOCALAPPDATA%\HugoDesk\app-window`). Without Edge or Chrome, HugoDesk opens in your default browser.

#### Start it on macOS or Linux

Install Node.js 20 or newer first ([nodejs.org](https://nodejs.org/), or `brew install node` on macOS). Then
download and unpack HugoDesk as above, open a terminal in its folder and run:

```sh
sh start-hugodesk.sh                                   # the welcome screen lets you choose the site
HUGO_SITE=/path/to/my-hugo-site sh start-hugodesk.sh   # or open this site straight away
```

It installs the packages on the first start and opens <http://localhost:4321/> in your browser. Press **Ctrl+C**
in the terminal to stop it.

#### For developers: with Git and npm

```sh
git clone https://github.com/nickydewestelinck/hugodesk.git
cd hugodesk
npm install
npm start                                              # then open http://localhost:4321/
```

The terminal shows which site and which config file HugoDesk is editing. Press **Ctrl+C** to stop it. Update with
`git pull` and `npm install`.

### 3. Remembering the site without the script

Copy `hugodesk.example.json` to `hugodesk.json` and set `site` to your site's folder, absolute or relative to
the HugoDesk folder:

```json
{
  "site": "../my-hugo-site"
}
```

Every other setting is optional; see [Settings file](#settings-file-hugodeskjson). Restart HugoDesk after
changing it.

### 4. Switching between websites

Click the website name **under the HugoDesk logo** (*Local CMS · My Blog ▾*). The menu shows:

- **Editing**: the website open now;
- **Recent websites**: the ones you opened before (× removes one from the list);
- **Found next to this website**: other Hugo sites in the same parent folder;
- **Choose folder…**: opens File Explorer's folder picker (on macOS the Finder's, on Linux zenity's); pick the
  folder that holds `hugo.toml`.

Choosing one switches HugoDesk to that website straight away; no restart needed. The Hugo preview of the previous
site is stopped. Each website keeps its own add-ons and settings. The recent list is kept in `sites.json` in the
HugoDesk (settings) folder. The next start opens the website you used last, unless `-Site` or `site` in
`hugodesk.json` says otherwise.

**Clear website info** (bottom of that menu, also **Clear list** on the welcome screen) makes HugoDesk forget every
website: the open one, the recent list and `site` in `hugodesk.json` (your other settings there stay). It stops the
preview and shows the welcome screen. Your websites, and HugoDesk's backups and trash, are not touched.

**Which website HugoDesk opens at the start**, in this order: `-Site` (start script) or the `HUGO_SITE` environment
variable → `site` in `hugodesk.json` → the website you opened last → the folder above HugoDesk. None of these: the
welcome screen. Until a website is chosen, the other screens are hidden.

---

## A tour of the screens

| Screen | What it does |
|---|---|
| **Dashboard** | Post and page counts, recent posts, build the site. While the preview runs, a small **live preview** of your site (desktop or mobile) that updates as you save; click it to open the full preview. |
| **Search… (Ctrl+K)** | At the top of the menu, or **Ctrl+K** anywhere: type a few letters to jump to any screen (also the add-on screens), or to open a post or page by its title. **↑ ↓** to choose, **Enter** to open, **Esc** to close. |
| **Preview bar** | Always at the bottom of the window: **Start preview** / **Stop preview** and **Open preview** (greyed out until the preview runs), with its status and address. |
| **Content → Posts / Pages** | Lists with **Published / Drafts / Scheduled / All posts / Pages** tabs, search, and bulk publish, unpublish or **delete** (tick posts; the Delete button turns red). Deleted items go to the trash. |
| **Post editor** | See [Writing posts](#writing-posts). |
| **Content → Media** | **Site images**: the library in `static/images/` (or the folder you choose): upload, browse, delete. **Post & page images**: every image stored next to a post, grouped per post, with a filter for images the post doesn't use (safe to delete). |
| **Site & design → Settings** | Title, base URL, language, copyright, posts per page, code highlighting, permalinks, Google Analytics ID. |
| **Site & design → Theme** | Switch between the themes in `themes/` (those with `cms = true` in their `theme.toml` first, the others below them). **Add a theme** puts a new one in `themes/` from a **Git link** (as a Git submodule when your site is a Git repository, else the files are copied; without Git, GitHub links are downloaded as a ZIP), a **ZIP file** (a link or a file on your PC) or a **folder on this PC**; it then shows what the theme needs (minimum Hugo version, an `exampleSite/` with its settings) and an **Activate** button. Something that is not a theme (for example HugoBlox kit, a project of Hugo Modules) is refused with an explanation, and nothing is left behind; folders in `themes/` that are not a theme are listed under **Not recognised as a theme** with a **Remove** button (a Git submodule is removed the Git way, a plain folder goes to the trash). Themes that support colour palettes (`palettes = true` in their `theme.toml`, palettes in `data/palettes.toml`) also get a **Colour palette** picker with a light and dark preview. |
| **Site & design → Theme settings** | Everything under `params` in your config, as a form, plus **+ Add setting** for options from your theme's docs. |
| **Site & design → Navigation menus** | Hugo's `main` menu (with drop-downs) and any other menu your theme uses. |
| **Site & design → Social Icons** (Beacon) | Your social media links: the icons on the left of the top bar on every page, also shown in a footer column when *Show the social icons from the top bar* is on there. Per link a name (tooltip), a built-in icon or your own logo image, and the address; ↑ / ↓ change the order. (Moved here from Header & top bar.) |
| **Publish → Status** | The branch, whether it's in sync with the remote, and every file changed since the last commit. |
| **Publish → Publish** | Put your changes live with Git: a commit message box with *Push after commit*. The commit runs in the background: **Check status** shows the current step (adding, committing, pushing), how long it has been running and Git's output so far, which helps when a push is slow; the page also checks by itself every few seconds. Also opened by the **Publish** button at the top right of every screen. |
| **Publish → Commit history** | The last 15 commits, newest first: their ID (on a green background), message and date/time; commits not pushed yet are marked. |
| **Publish → GitHub Actions** | Only for a site whose repository is on GitHub: the latest workflow runs (usually the build and deploy after a push) with their status (Success, Failed, Running…), workflow, branch, start time and duration, and a link to each run on GitHub. Updates itself every 15 seconds while a run is busy. A **private** repository needs the GitHub CLI, signed in once (*Sign in to GitHub…* opens GitHub's own sign-in; HugoDesk never sees your password). |
| **Insights → Analytics** | Google Analytics 4 numbers per page, referrer, country and device, with four tabs: **Overview**, **Months** (the last 12 months or one year, day by day: shaded by how busy each day was, with month totals, the change against the month before and the same month a year earlier, and the posts published per month), **Years** (every year side by side, month by month, with year totals, the change against the year before and the posts published per year) and **Realtime**. Click a year, month or day to open it in the Overview. Optional. |
| **Insights → Analytics import** | Import older Google Analytics exports (Universal Analytics, GA4 CSV files), so the Stats go back further than your GA4 property. |
| **Insights → Analytics settings** | Connect your GA4 property (service account key) and set the Measurement ID your website uses. |
| **Tools → Plugins** | Check which extra features your theme already has, and activate or deactivate the rest. See [Add-ons](#add-ons-extra-features-for-your-theme). Active add-ons get their own screen under **Add-ons** in the menu. An add-on that has a newer version in this HugoDesk shows **Update available** and an **Update** button: the files you didn't change get the new version (a copy of each goes to `backups/`), files you changed yourself are kept and listed, and new settings get their default. |
| **Tools → WordPress import** | Copy posts **and pages** from a WordPress site: text, images, tags, SEO data. Pages keep their old address (also sub-pages like `/services/intune/`) and can be added to a menu straight away. Content made with page builders (Divi, Elementor…) or leftover WordPress shortcodes is pointed out. |
| **Tools → Backup & restore** | Zip the whole site to a local folder and/or Azure Blob Storage, and restore it. |
| **Tools → Raw files** | Edit the config file and the data files as text (checked before saving, comments kept). Also your website's own templates in `layouts/` (`.html`), opened with **Edit …** on **Plugins** for a feature your site has its own version of: saved with a backup but not checked, so open the preview afterwards. Theme files are never edited here. |
| **Tools → Data files** | Every TOML, YAML or JSON file in `data/`, as a form built from its contents. |
| **Tools → Social posts** (Preview) | Schedule posts about your articles on X, Bluesky and LinkedIn (sent by GitHub Actions). Optional. |
| **Help & about → Version** | Name, version, license and links to GitHub (source code, license, report a problem) and Buy Me a Coffee. The version (for example **HugoDesk v1.0**) is also shown at the bottom of the menu, under the colour switches; click it to open this screen. |
| **Help & about → Changelog** | Every version of HugoDesk and its features, newest first (from `CHANGELOG.md`). |
| **Help & about → Information** | This installation: the Node.js version, the system and the folder with HugoDesk's settings and backups, with links to the documentation and the System check. |
| **Help & about → MIT License** | The full license text (from the `LICENSE` file), with a link to it on GitHub. |
| **Help & about → Support HugoDesk** | Why support HugoDesk and a thank-you, with a **Buy me a coffee** button that opens Buy Me a Coffee in your browser (payment is handled there). The link comes from `funding` in `package.json`. |

WordPress import, Analytics, Social posts, Backup, the SEO panel and the Theme screen can be switched off (see
[Settings file](#settings-file-hugodeskjson)). At the bottom of the menu, the **System / Light / Dark** switch changes HugoDesk's
own look (kept in your browser; it doesn't affect your website).

---

## Writing posts

**Posts → + New post** creates `content/<posts folder>/<slug>/index.md` (a folder per post, so images can sit
next to it) as a draft, and opens the editor.

**The editor**

- **Toolbar:** Undo / Redo, bold, italic, a **Heading…** menu (H1 to H5), bullet list, numbered list, quote, inline
  code, a **Code block…** menu (PowerShell, JSON, Bash, YAML, XML, HTML, CSS, JavaScript, Python, C#, SQL, KQL, plain
  text), link, image, table and **Find & Replace**. Most of these are icon buttons: point at one to see its name and
  keyboard shortcut. A second row underneath, on the right, has *Save new images as WebP* (posts) and the view
  buttons **Write**, **Split** and **Preview**. With the Link cards add-on there is also a **Link card** button, and with the Google AdSense
  add-on an **Advertisement** button (a megaphone; it inserts `{{< adsense >}}`, shown as a dashed *Advertisement*
  box in the preview). These also appear when your theme or website has its own link cards or ads.
- **Headings:** the **Heading…** menu makes the line the cursor is on a heading of level **H1** to **H5**. On a line
  that already is a heading, the level changes (no double `##`); **Normal text** makes it a normal line again. The
  post title usually already is the page's H1, so use **H2** for sections.
- **Find & Replace:** the **Find & Replace** button in the toolbar (the magnifying glass), or **Ctrl+F** (find) / **Ctrl+H** (replace) in
  the text. Every match is
  highlighted and the bar shows *3 of 12*; **Enter** / **F3** goes to the next match, **Shift+Enter** /
  **Shift+F3** to the previous one. **Aa** matches upper and lower case exactly, **W** finds whole words only and
  **.\*** uses a regular expression (the replacement can use `$1`, `$2`…). **Replace** replaces the current match
  and goes to the next (**Enter** in the Replace field); **Replace all** replaces every match at once
  (**Ctrl+Enter**), and one **Undo** puts them all back. **Esc** closes the bar. Text you selected first becomes
  the search.
- **Undo / Redo:** the buttons or **Ctrl+Z** / **Ctrl+Y** (also **Ctrl+Shift+Z**). Every toolbar action is one step.
- **Autosave:** 1.5 seconds after every change the post is saved (switch it off with **Autosave** in the top bar;
  the choice is remembered). **Ctrl+S** or **Save changes** saves straight away. Leaving the editor saves what's
  still waiting.
- **Images:** paste a screenshot (**Ctrl+V**) or drag image files into the text. They are saved in the post's
  folder (optionally converted to WebP) and HugoDesk asks for the alternative text, an optional title and caption.
- **Preview:** **Write** (pencil: the editor only), **Split** (the editor with the preview next to it; the default)
  or **Preview** (eye: the preview only), at the right of the toolbar's second row; the active one is highlighted.
  The preview shows code with editor colours and line numbers, link cards as cards, and images with their captions.
- **Side panel:** publish on/off, publish date (a future date schedules the post), URL slug, tags, categories,
  redirects from old URLs, options from active add-ons, and **Delete**.
- **SEO panel** under the text: focus keyphrase, SEO title, meta description, Google and social previews and a
  live checklist.
- **Other front matter:** every other field the post has (whatever your theme reads), plus **+ Add field**.

**Drafts and publishing.** A draft is only visible in the preview (`hugo server -D`), not on the built site.
Untick **Published** to make it a draft again. In the Posts list you can publish or unpublish many posts at once.

---

## Add-ons: extra features for your theme

Many themes are plain: no sidebar, no top bar, no speaking page. **Add-ons** add those features to any theme,
and take them away again. They never change the theme itself, so updating the theme doesn't remove them.

### Step by step: enable an add-on

1. Make sure Hugo **0.146 or newer** is installed (`hugo version`) and your theme is in `themes/`.
2. In HugoDesk, open **Tools → Plugins**. For every add-on you see a status:

   | Status | Meaning | What you can do |
   |---|---|---|
   | **Built into your theme** | Your theme already has this feature (for example its own sidebar). | Nothing to activate: HugoDesk manages the theme's own version. Its buttons take you there, for example **Sidebar**, **Header & top bar**, **Speaking**, **Events** or **Settings → Cookie banner** for the Beacon theme, and the editor's **Box…**, **Code block…** and **Link card** for boxes, code and link cards. For a theme HugoDesk has no screen for, **Theme settings** lists all of the theme's options. |
   | **Already in your site** | Your website has its own version in `layouts/`. | Nothing to activate: HugoDesk doesn't change your version, but its buttons take you to where you manage it, for example **Settings → Code highlighting style** or the editor's **Link card**, and **Theme settings** for its options in your config. **Edit …** opens your own template in **Raw files** (saved with a backup; it isn't checked, so open the preview afterwards). |
   | **Available** | The feature is missing. | Click **Activate**. |
   | **Active** | Installed by HugoDesk. | **Settings →** to configure it, **Deactivate** to remove it. |

3. Click **Activate** and confirm. HugoDesk copies the add-on's files into your website and tells you what it
   created (for example `content/links.md`).
4. If the add-on has settings, it appears in the menu under **Add-ons** (for example **Sidebar**). Fill in the
   settings and click **Save changes**.
5. Click **Start preview** in the bar at the bottom of the window, then **Open preview** to see it on your site.
6. When you're happy, publish the site (see [Publishing your site](#publishing-your-site)). The add-on's files
   are part of your website, so they go live with it.

### The add-ons

| Add-on | What it adds | After activating |
|---|---|---|
| **Code blocks** | Code in posts gets editor colours, line numbers and a bar with the language and a **Copy** button. | Write code blocks with a language: use **Code block…** in the editor, or `` ```powershell `` … `` ``` ``. Blocks without a language show as plain text. Hide numbers for one block with `` ```powershell {linenos=false} ``. |
| **Styled boxes** | Coloured **Info**, **Warning**, **OK** and **Error** boxes in posts, with an icon and a title. Built into the Beacon theme; this add-on brings them to any theme. | In the editor, pick a type under **Box…** (select text first to put it in the box). In Markdown: `> [!WARNING] Optional title` followed by `> Your text`. GitHub's `NOTE`, `TIP`, `IMPORTANT` and `CAUTION` work too; ordinary quotes stay quotes. Needs Hugo 0.132 or newer. |
| **Links in a new tab** | A link in a post that opens in a new browser tab (`target="_blank"`, with `rel="noopener noreferrer"`). | In the editor, click **Link**, fill in the address and text and tick **Open in a new tab**. In Markdown: `[text](https://… "_blank")`. Other links are not changed. |
| **Link cards** | A link shown as a card with the page's image, title and description. | In the editor, click **Link card** and paste an address. HugoDesk reads the page, saves its preview image next to your post and inserts `{{< link-card url="…" title="…" … >}}`, which you can edit. |
| **Images & captions** | Images in posts centred (at most 75% wide, full width on phones), a caption underneath, click to enlarge. | Captions: fill in **Caption** when inserting an image, or write `{caption="…"}` on the line directly under the image. |
| **Sidebar** | A sidebar next to your content with **About me**, **Recommendations** (the first few, with a **More** link to a **links page** that lists all of them) and **Latest posts**. | Open **Add-ons → Sidebar**: fill in the About box, add recommendations (paste a link: the title and icon are fetched for you), choose how many show in the sidebar and on which pages the sidebar appears. The links page is `content/links.md`; add it to a menu if you like. Per post: **Options → Table of contents in the sidebar** shows only that post's table of contents there, highlighting the section being read. |
| **Top bar** | A slim bar above everything with the date and time, a few links, a short message and social icons. | Open **Add-ons → Top bar**: choose **Date and time** (date and time, date only or time only, optionally with seconds; shown on the left in each visitor's own time zone), add **Links** (with *Open in a new tab* if you like), write the message (Markdown links allowed), add social links (LinkedIn, X, Bluesky, GitHub…) and pick colours. A thin line separates the date and time, the links and the message. The links of a menu named `top` (**Navigation menus**) are shown too. |
| **Speaking page** | `content/speaking.md`: your talks, upcoming (highlighted) and past, with event, location, abstract and links to slides and recordings, and under the title buttons to your **Sessionize** and **run.events** speaker profiles. | Add talks under **Add-ons → Speaking**; fill in your profile links in the **Speaker profiles** card at the top of that screen (a button only shows when its link is filled in; the button texts can be changed). The Beacon theme has the same card on its **Speaking** screen. Future dates show under "Upcoming" automatically. Add the page to your main menu under **Navigation menus** (page `/speaking`). |
| **Events page** | `content/events.md`: events you organise, upcoming with a **Register** button, past with recording, slides and photos. | Add events under **Add-ons → Events**, then add `/events` to a menu. |
| **Tools page** | `content/tools.md`: the tools you built, with a title card that counts them (and how many are free or paid), then one card each with logo, title, a **Free** or **Paid** label, short description and buttons to the **GitHub repository** and the **README**. | Add tools under **Add-ons → Tools** (↑ ↓ sets the order; logos go in `static/images/tools/`). Leave the README link empty to link to the README on the repository's page. Then add `/tools` to a menu. |
| **Cookie consent** | A banner (bottom left) that asks visitors before Google Analytics is used, with **Accept**, **Reject** and a link to your privacy policy. Analytics is only loaded after *Accept*; the choice is kept for 12 months; *Reject* removes the `_ga` cookies. A small **Cookie settings** button (or any link to `#cookie-settings`, e.g. in a footer menu) lets visitors change their choice. | Save your Measurement ID under **Insights → Analytics settings** (no ID: no banner). Activate the add-on; while it is active, Hugo's own Google Analytics template is switched off (`privacy.googleAnalytics.disable = true` in the config; deactivating puts it back), so the theme can't load Analytics without asking. Texts, the privacy policy page and **Show the site logo** (on the left of the banner; the site's own logo, or another one for light and dark mode): **Site add-ons → Cookie consent**. **Insights → Analytics settings** shows whether visitors are asked, and lists theme templates that load Analytics themselves (those must be edited, as no banner can stop them). |
| **Google AdSense** | Ads from your Google AdSense account: an ad card in the **sidebar** (between Recommended and Latest posts, with the Sidebar add-on), ads **in posts** wherever you place them, and optionally **Auto ads**. Adds the AdSense verification tag to every page and creates **`/ads.txt`** from your publisher ID (your own `static/ads.txt` is used instead when you have one). Each ad has a small label (e.g. *Advertisement*); an ad space Google can't fill, for example before your site is approved, hides itself. | Open **Site add-ons → Google AdSense** and fill in your **Publisher ID** (AdSense → Account → Settings → Account information). Publish the site, then verify it in AdSense under **Sites** with the **ads.txt** option and request a review. For the **sidebar**, create a **Display ad** unit under **Ads → By ad unit** (shape *Square*, size *Responsive*) and paste its *data-ad-slot* number under **Ad in the sidebar** (shape *Square / rectangle*). For **posts**, create an **In-article ad** unit, which fills the width of your text, and paste its number under **Ads in posts** with shape *In-article*. In the editor, the **Ad** button places `{{< adsense >}}` in a post (the preview shows a dashed box there); `{{< adsense slot="…" format="…" >}}` uses another ad unit or shape for one ad. Turn **Auto ads** off in AdSense (**Ads → By site**) unless you want Google to add more ads. **Consent:** with the Cookie consent add-on, visitors who didn't click *Accept* get non-personalised ads; for visitors from the EU and UK, Google also requires its consent message (**AdSense → Privacy & messaging → European regulations**). Mention AdSense in your privacy policy. When you deactivate the add-on, HugoDesk lists the posts that still contain `{{< adsense >}}`: remove it there first, or the site no longer builds. |
| **Maintenance mode** | One switch that shows a maintenance page for **every** address of your live site, and puts it back online. | Only for sites on **Azure Static Web Apps** that deploy from Git. Open **Add-ons → Maintenance mode**, set the text, and use the red button. HugoDesk commits and pushes only the maintenance files; the change is live a few minutes after the deployment. |

**Maintenance page look.** The maintenance page is made in your website's style, always in its **light mode** (also for visitors who use dark mode): the website's light background with a white card, its logo on top (built into the page; without a logo, the site's title and tagline), and its fonts (Google Fonts) for all the text. The colours are read from the theme's CSS and Beacon's colour palette. **Maintenance mode → Look** shows what was found; set another logo, font, accent or background colour there, or switch the website's style off for a neutral page. The **Preview** card (right under Status) shows the page as visitors will see it, as you type and change the look (also before you save), with **Desktop** and **Phone** sizes; **Open the saved page ↗** opens the last saved version in a browser tab. Save with **Save changes** at the top of the screen (or **Ctrl+S**), like in the post editor; while maintenance mode is on it is called **Save and publish** and publishes the updated page straight away.

**Colours.** Add-ons use their own neutral styling that follows your visitors' light / dark mode, and themes with
a dark-mode switch (`data-theme="dark"` or class `dark`, as in PaperMod). Choose the accent colour for links and
highlights under **Add-ons → Look**.

### What activating changes in your website

Only files in your **website** change, never the theme:

| What | Where |
|---|---|
| Templates | `layouts/…` (for example `layouts/_partials/hugodesk/sidebar.html`, `layouts/links.html`) |
| Styles and scripts | `assets/hugodesk/` (bundled into one CSS and one JS file on every page) |
| Settings | `params.hugodesk.*` in your site config (plus a few `markup` settings for code blocks and images) |
| Your content | `content/links.md`, `content/speaking.md`, `content/events.md`, `data/hugodesk/*.toml` |
| A record of what was installed | `.hugodesk/addons.json` (commit it with your site) |

Add-ons that show something on **every page** (the styles, the top bar, the sidebar) need a few lines in the
template that builds your pages, usually the theme's `baseof.html`. HugoDesk copies that template into your
website's `layouts/` folder (Hugo then uses the copy instead of the theme's) and adds clearly marked lines:

```
{{/* hd< */}}{{ partial "hugodesk/hooks/head.html" . }}{{/* >hd */}}</head>
```

The Add-ons screen lists these copies under **How add-ons are placed in your theme**.

### Deactivating, theme updates and switching themes

- **Deactivate** removes exactly the files and marked lines the add-on added. A file you changed yourself is moved
  to HugoDesk's `trash/` instead of being deleted. Your pages, data files and settings are **kept**, so activating
  the add-on again brings everything back.
- **Shortcodes still in use**: an add-on with a shortcode (Link cards, Google AdSense) is checked first. When posts
  or pages still use it, HugoDesk lists them (file and line) and asks before deactivating, because Hugo can't build
  a site whose content calls a shortcode that no longer exists. Cancel, remove the shortcode from those pages, and
  deactivate again. Escaped examples such as `{{</* link-card */>}}` don't count.
- **After updating your theme**, open **Add-ons** and click **Check and update placement**. When the theme's
  page template changed, HugoDesk re-makes its copy from the new version (with a backup of the old one).
- **After switching to another theme** (Theme screen), also click **Check and update placement**, and check the
  statuses: the new theme may have some features built in.

### Requirements and limits

- Hugo 0.146 or newer (the add-ons use Hugo's current template folders such as `layouts/_partials/`).
- The theme must be in `themes/<name>/`; themes loaded as Hugo Modules aren't detected yet.
- The sidebar needs a theme whose page template has a `{{ block "main" . }}` (almost all themes do). If a hook
  can't be placed, the Add-ons screen says so.
- Tested with **PaperMod** and **Beacon**. Very unusual themes may need small CSS tweaks in your own stylesheet.

### Making your own add-on

An add-on is a folder in `addons/` (in the HugoDesk folder) with an `addon.json` and the files it installs under
`files/` (same paths as in the website), plus optional `addon.css` / `addon.js`. Its settings screen is built from
the `screen` part of `addon.json`, with the same field types as the rest of HugoDesk (text, textarea, number,
bool, select, color, image, date, url, tags, group, list). The comment at the top of `addons.js` describes every
field; the add-ons in `addons/` are working examples. Restart HugoDesk after adding one.

---

## Publishing your site

HugoDesk edits files on your computer. Nothing changes on your live site until you build and publish it:

- **Your host deploys from Git** (GitHub Pages, Netlify, Cloudflare Pages, Azure Static Web Apps…): on the
  **Publish** screen (menu **Publish → Publish**), check the changed files, write a short message and click **Commit**
  with *Push after commit* ticked. Include the add-on files: `layouts/`,
  `assets/hugodesk/`, `content/`, `data/` and `.hugodesk/`.
- **You upload the files yourself:** use **Build** on the Dashboard (runs `hugo`), then upload the `public/`
  folder.

Drafts and posts with a future date are not part of the built site.

---

## Settings file (`hugodesk.json`)

Every key is optional.

| Key | Default | What it does |
|---|---|---|
| `site` | the folder above HugoDesk | Folder of your Hugo site. The Windows start script can write this for you (`-Remember`). |
| `preset` | automatic | Leave it out to let HugoDesk choose per website. `"generic"` or `"beacon"` fixes it (see [Presets](#presets)). |
| `postsSection` | from `params.mainSections`, else `"posts"` | Folder(s) in `content/` that hold your blog posts, e.g. `"blog"` or `["blog", "news"]`. New posts go into the first one. |
| `mediaFolder` | `"images"` | Folder in `static/` used by the media library and image uploads. |
| `frontMatter` | from `archetypes/default.md`, else the config format | Format for **new** files: `"toml"`, `"yaml"` or `"json"`. Existing files always keep their own format. |
| `analyticsIdKey` | `"services.googleAnalytics.id"` | Where the Google Analytics Measurement ID is stored in your config. Change it if your theme reads it elsewhere (e.g. `"params.googleAnalytics"`). |
| `port` | `4321` | Port for HugoDesk itself (or the `CMS_PORT` environment variable). The Windows start script uses the next free port when it's taken. |
| `hugoPort` | `1313` | Port for the Hugo preview (or `HUGO_PORT`). Same as above. |
| `features` | all `true` | Switch screens off: `wordpress`, `analytics`, `social`, `backup`, `seo`, `themes`. For example `{ "social": false, "wordpress": false }`. |

Restart HugoDesk after changing `hugodesk.json`.

### Presets

HugoDesk picks the preset **by itself, per website**: `beacon` when the website's active theme is a Beacon theme
(`beacon`, `beacon-christmas`, …, or a theme whose `theme.toml` says `preset = "beacon"`), otherwise `generic`.
It follows along when you switch websites. Set `preset` in `hugodesk.json` only to override that.

- **`generic`** works with any theme. The post editor shows Hugo's own front matter fields (title, date,
  draft, slug, tags, categories, description, aliases). Every other field your theme uses, such as `cover.image`,
  `author` or `series`, shows under **Other front matter**. Use **+ Add field** there to add new ones; use a dot
  for nested fields, e.g. `cover.image`. Extra features come from [add-ons](#add-ons-extra-features-for-your-theme).
- **`beacon`** is for sites built on the Beacon theme that HugoDesk was first made for. It adds the About,
  Speaking, Events, Header & top bar, Sidebar, Footer and Social Icons screens for that theme's own features (the Footer screen
  has one list of **columns** in their order left to right, ↑ / ↓ to move one; tick *Site column* for the column with the
  site's name and description, which can be placed anywhere. It also sets the **bottom line** at the very bottom of every page: `{year}` for the current year, Markdown links;
  empty keeps “© year, author. Built with Hugo.”). It also
  adds the featured image fields, the post options and the styled "Box…" callouts in the editor, and saves the
  Google Analytics ID where Beacon reads it (`params.analytics.google`). Don't force it on for other themes.

---

## How HugoDesk treats your files

**Front matter.** TOML (`+++`), YAML (`---`) and JSON (`{ }`) front matter can all be read and edited. A file is
always saved in the format it already had. New posts are created as `content/<postsSection>/<slug>/index.md`
(a page bundle, so images can sit next to the post).

**Publish / unpublish** (including bulk) changes only the `draft` line, so the rest of the file stays as it was.

**Comments in the config and data files:**

| Format | Saving from a form screen |
|---|---|
| YAML | Only the values you changed are rewritten. Comments and layout are kept. |
| TOML | Only what you changed is edited: a value on its own line, a changed list of tables (`[[…]]`, e.g. social icons) block by block. Comments, order and layout of everything else are kept. HugoDesk reads the result back first; in the rare case it can't make the change this way (e.g. keys that need quotes), the file is rewritten as before, keeping the comment block at the very top. |
| JSON | The file is rewritten neatly (JSON has no comments). |

The **Raw files** screen always keeps everything exactly as you type it. Small single-value changes (switching
theme, setting the Analytics ID, settings added by add-ons) are made as minimal edits that keep comments in every
format.

**Backups.** Before HugoDesk overwrites a file, it copies the old version to `backups/<timestamp>/` in the
HugoDesk folder. Autosave makes at most one backup per post every 10 minutes, so the folder doesn't fill up while
you type. Deleted posts, pages and images are moved to `trash/<timestamp>/` instead of being deleted.

**Drafts and scheduled posts.** The preview runs `hugo server -D`, so drafts are visible there. Drafts and posts
with a future date are not part of the built site.

---

## Making it fit your theme

Themes read different front matter fields and settings. To get the most out of HugoDesk:

1. Look in your theme's README or its `archetypes/default.md` for the front matter fields it uses, for example
   a cover image. Add them to a post under **Other front matter → + Add field**. Fields a post already has
   always show there, so posts made with `hugo new` from your theme's archetype show its fields straight away.
2. Open **Theme settings** and add the `params` your theme documents (logo, social links, colours…).
3. If your theme shows a `footer` or other extra menu, add it under **Navigation menus → + Add another menu**,
   using the name your theme expects.
4. Open **Add-ons** for features your theme doesn't have.
5. The **SEO** panel stores `description` (used by nearly every theme) and also `seoTitle`, `keyphrase`,
   `ogImage`, `canonical` and `noindex`. Only `description` is read by most themes; the others are used for
   the checklist and only change your pages if your theme's templates use them. Switch the panel off with
   `"features": { "seo": false }` to get a plain description field instead.
6. The Google Analytics ID is stored at `services.googleAnalytics.id`, which Hugo's built-in
   `google_analytics.html` template reads. If your theme uses another key, set `analyticsIdKey`.

---

## Optional integrations

All of these are set up from their own screen in HugoDesk, which explains each step. Their keys and secrets are
saved in JSON files in the HugoDesk folder, **never in your site**.

- **WordPress import.** Public posts need no login. For drafts and private posts, use a WordPress
  *Application Password*.
- **Analytics.** Needs a Google Analytics 4 property. To see the numbers inside HugoDesk, you also need a
  Google Cloud service account with read access to that property (set up under **Insights → Analytics settings**).
- **Social posts.** Needs your site in a **GitHub** repository and the GitHub CLI (`gh`). HugoDesk installs a
  workflow (`.github/workflows/social-posts.yml`) in your site and keeps the queue on a separate `social`
  branch, so it never triggers a site deploy.
- **Backup to Azure.** Needs an Azure Storage account (a connection string or a SAS URL). Local backups need
  nothing extra.

---

## Files HugoDesk creates

**In the HugoDesk folder** (or in the folder set with the `HUGODESK_DATA` environment variable). The included `.gitignore`
already excludes them:

| File / folder | Contents |
|---|---|
| `hugodesk.json` | Your settings. |
| `sites.json` | The recently opened websites (site menu under the logo). |
| `backups/`, `trash/`, `tmp/` | Old versions of files, deleted items, temporary files. |
| `backup-settings.json` | Backup settings and Azure keys. **Secret.** |
| `analytics-settings.json` | GA4 property and service account key. **Secret.** |
| `analytics-data.json` | Imported statistics. |
| `social-settings.json` | X, Bluesky and LinkedIn keys. **Secret.** |
| `social-queue/` | Git worktree of the `social` branch. |

Never commit the secret files, and don't share the HugoDesk folder with them in it.

**On Windows, in `%LOCALAPPDATA%\HugoDesk`** (the app window; safe to delete, it is set up again on the next start):

| File / folder | Contents |
|---|---|
| `webview2-sdk/` | The WebView2 SDK files, downloaded on the first start. |
| `webview2-data/` | The window's browser data: HugoDesk's own settings (light/dark…). |
| `window.json` | The window's size and position. |
| `webview2-error.txt` | Why the WebView2 window could not open, if it couldn't. |
| `app-window/` | The Edge/Chrome profile, only when that window is used instead. |

**In your website**, only what you create (posts, pages, images, settings) and what active add-ons need (see
[What activating changes in your website](#what-activating-changes-in-your-website)). These belong to your site:
commit them with it.

---

## Security

- HugoDesk only listens on `127.0.0.1` and only answers requests addressed to `localhost` / `127.0.0.1` (this
  blocks DNS-rebinding tricks).
- Every API call needs a custom header, so other websites open in your browser cannot call it.
- File paths are checked, so nothing outside the site, the data folder or the media folder can be read or written.
- There is no login: anyone who can use your computer while HugoDesk is running can edit the site. Stop it when
  you're done.

## Limitations

- **Split config folders.** With `config/_default/`, HugoDesk edits only `config/_default/hugo.*`. Settings in
  separate files such as `params.toml` or `menus.toml` are not shown on the form screens.
- **Multilingual sites** with a content folder per language are listed and editable as pages. New posts always
  go into the first posts section, and there is no translation management.
- **Themes as Hugo Modules** (`module.imports`) are not switched on the Theme screen and not detected by add-ons;
  edit them in Raw files.
- **Shortcodes** other than link cards show as code in the preview. Headless bundles and custom output formats are
  left untouched but get no special editor.
- **Maintenance mode** only supports Azure Static Web Apps.
- **macOS / Linux start script** doesn't ask for the site or pick free ports; use `hugodesk.json` / `HUGO_SITE`
  and the `port` setting.

## Updating HugoDesk

1. Download and unpack the new version, as in [Download and unpack HugoDesk](#1-download-and-unpack-hugodesk).
2. Copy your own files from the old HugoDesk folder into the new one: `hugodesk.json`, `sites.json`, the
   `*-settings.json` files and the `backups/`, `trash/` and `social-queue/` folders (those that exist).
3. Start the new version with `start-hugodesk.ps1`. It installs its packages again on the first start.
4. Works? Delete the old folder.

Used `git clone`? Then `git pull` and `npm install` instead; your own files are not in Git.

After an update, open **Add-ons** and click **Check and update placement** if you use add-ons; to get newer
versions of an add-on's files, deactivate and activate it again (your settings and content are kept).

## Troubleshooting

| Problem | Fix |
|---|---|
| Right-click → **Run with PowerShell** shows red text such as *running scripts is disabled* or *is not digitally signed*, or the window closes at once | Your PC (often a work PC) doesn't allow PowerShell scripts downloaded from the internet. Double-click **`start-hugodesk.cmd`** in the same folder instead: it starts the same script. Still blocked? Right-click the downloaded zip → **Properties** → tick **Unblock** → **OK**, unpack it again and start again. |
| *Install Node.js (LTS) now?* fails, or the start script says Node.js was not found | Install Node.js yourself from [nodejs.org](https://nodejs.org/) (the LTS version), then start HugoDesk again. |
| HugoDesk opens with the welcome screen instead of my website | It didn't find a website (first start, or the folder moved). Choose it there, or start with `-Site "C:\path\to\site"`, or set `site` in `hugodesk.json`. The folder must contain `hugo.toml`, `hugo.yaml`, `hugo.json` (or `config.*`), directly or in `config/_default/`. |
| HugoDesk opens in an Edge/Chrome window instead of its WebView2 window | The console says why. Usually the WebView2 Runtime is missing (install it from [Microsoft's WebView2 page](https://developer.microsoft.com/microsoft-edge/webview2/), *Evergreen Bootstrapper*) or the first-start download was blocked (check the internet connection or proxy, then start again). To start the window setup over, delete `%LOCALAPPDATA%\HugoDesk\webview2-sdk`. |
| *Port 4321 is already in use* | The Windows start script picks the next free port by itself. With `npm start`, set `"port": 4322` in `hugodesk.json`. |
| My posts show up as Pages | Your posts are in another folder than `params.mainSections` says. Set `postsSection` in `hugodesk.json`. |
| **Start preview** does nothing | Hugo is not on your `PATH`. Run `hugo version` in a terminal to check. **Show preview log** on the dashboard shows Hugo's output. |
| A post shows *Could not read the front matter* | The front matter has a syntax error. Open the file in a text editor and fix it; HugoDesk won't save over a file it cannot read. |
| A field my theme needs is missing | Add it under **Other front matter → + Add field** (posts) or **Theme settings → + Add setting** (config). |
| An add-on can't be activated: *Add-ons need Hugo 0.146 or newer* | Update Hugo (`winget upgrade Hugo.Hugo.Extended` or from gohugo.io) and restart HugoDesk. |
| An add-on says *Built into your theme* (or *Already in your site*) but I want the add-on | HugoDesk never replaces a feature your theme or website already has, so the two can't get in each other's way. Use that version instead: the buttons under the add-on on **Plugins** open the screens where HugoDesk manages it (**Theme settings** for themes HugoDesk has no screen for; **Edit …** for your website's own template). |
| The sidebar or top bar doesn't appear | Check **Add-ons → How add-ons are placed in your theme** for a message; click **Check and update placement**. Also check that the add-on's settings have content (an empty About box is hidden). |
| The add-ons look wrong after a theme update | **Add-ons → Check and update placement**. |
| Changes don't show on the live site | HugoDesk only edits files. Build and publish your site (see [Publishing your site](#publishing-your-site)), including the add-on files. |

## Appendix: creating a Hugo site

Create a site with a theme in a few Hugo commands, in a terminal. They need Hugo: install it first with the
Install button in HugoDesk's system check, or from [gohugo.io](https://gohugo.io/installation/). This example uses the popular
[PaperMod](https://github.com/adityatelange/hugo-PaperMod) theme; any theme from
[themes.gohugo.io](https://themes.gohugo.io/) works the same way.

```sh
hugo new site my-hugo-site --format toml       # creates the folder with hugo.toml, content/, themes/ …
cd my-hugo-site
git init                                       # optional, but needed to publish with Git later
git submodule add --depth=1 https://github.com/adityatelange/hugo-PaperMod.git themes/PaperMod
```

No Git? Download the theme as a ZIP from its GitHub page and unpack it into `themes/PaperMod/` instead.

Then open `hugo.toml` and make it look like this (use your own title and address):

```toml
baseURL = "https://example.org/"     # the address your site will have; can stay like this for now
languageCode = "en-us"
title = "My Blog"
theme = "PaperMod"                   # the folder name in themes/

[params]
mainSections = ["posts"]             # the folder in content/ that holds your blog posts
```

Check that the site works:

```sh
hugo new content posts/hello-world.md          # a first post (a draft)
hugo server -D                                 # then open http://localhost:1313/
```

You should see your site with the "Hello World" post. Press **Ctrl+C** to stop the preview.
