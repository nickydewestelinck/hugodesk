# HugoDesk: installation instructions and reference

A local, browser-based CMS for **any Hugo site**. HugoDesk runs on your own computer, opens in your browser and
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

---

## Quick start

For people who already have Node.js, Hugo and a Hugo site:

```sh
cd hugodesk
npm install
```

Then start it:

- **Windows:** right-click `start-hugodesk.ps1` → **Run with PowerShell**. The first time, HugoDesk opens with a
  welcome screen where you choose your website's folder; after that it opens that website straight away.
- **macOS / Linux:** `HUGO_SITE=/path/to/my-hugo-site ./start-hugodesk.sh`

Your browser opens HugoDesk. Go to **Site → Add-ons** to see which extra features your theme can get.

Everything else in these instructions explains these steps in detail.

---

## Prerequisites

### 1. Software on your computer

| Software | Needed for | How to check |
|---|---|---|
| **Node.js 20 or newer** ([nodejs.org](https://nodejs.org/), the LTS version) | Running HugoDesk | `node --version` shows `v20` or higher |
| **Hugo**, *extended* edition, **0.146 or newer** ([gohugo.io/installation](https://gohugo.io/installation/)) | The preview, the build button, image optimisation and **add-ons** | `hugo version` shows `v0.146` or higher and `+extended` |
| **Git** (optional) ([git-scm.com](https://git-scm.com/)) | The Publish screen (commit & push), maintenance mode, social posts | `git --version` |

On Windows, the easiest way to install them is with `winget` in a terminal:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Hugo.Hugo.Extended
winget install Git.Git
```

Close and reopen the terminal afterwards so the new commands are found. On macOS use `brew install node hugo git`.

HugoDesk works on Windows, macOS and Linux.

### 2. A Hugo site

HugoDesk edits an **existing** Hugo site: a folder with a config file (`hugo.toml`, `hugo.yaml`, `hugo.json`,
or `config.toml` / `.yaml` / `.json`, in the folder itself or in `config/_default/`), a `content/` folder and a
theme. It does not create a site from scratch.

**Already have a site?** Skip to the checklist below.

**No site yet?** Create one with a theme in a few commands. This example uses the popular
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

**Checklist: your site is ready for HugoDesk when**

- [ ] the folder has a config file (`hugo.toml` or similar) with a `theme` that exists in `themes/<name>/`;
- [ ] `hugo server -D` in that folder shows your site without errors;
- [ ] you know which folder in `content/` holds your posts (usually `posts/`; set it in `params.mainSections`).

> Themes loaded as **Hugo Modules** (`module.imports` instead of `theme = "…"`) work for editing, but the
> Theme screen and the add-on detection need the theme in `themes/`. See [Limitations](#limitations).

---

## Install and start HugoDesk

### 1. Put the HugoDesk folder somewhere

Choose one of these:

- **Next to your site (recommended).** Keeps HugoDesk, its backups and its secrets out of your site's Git repository.
  ```
  my-projects/
    hugodesk/        ← this folder
    my-hugo-site/    ← your site
  ```
- **Inside your site**, as a subfolder such as `my-hugo-site/hugodesk/`. HugoDesk then finds the site by itself
  (the folder above it). Add `hugodesk/` to your site's `.gitignore`.

### 2. Install the packages

Open a terminal in the HugoDesk folder:

```sh
npm install
```

### 3. Start it

**Windows:** right-click **`start-hugodesk.ps1`** → **Run with PowerShell**, or run `.\start-hugodesk.ps1` in a
PowerShell terminal in the HugoDesk folder. (Double-clicking a `.ps1` file opens it in Notepad instead; that's
Windows' default.) The script:

- checks Node.js and Hugo, and installs the packages on the first start;
- doesn't ask anything: **HugoDesk itself** opens the website you used last time. On the very first start (or when
  that folder is gone) it shows a **welcome screen**: choose the website folder in File Explorer, open a recent
  website, or one of the Hugo websites it finds next to the HugoDesk folder;
- **picks free ports**: when another program already uses port 4321 (or the preview port 1313), it uses the next
  free one and tells you;
- opens HugoDesk **in its own app window** as soon as it's ready: titled *HugoDesk | Your local CMS*, with the
  HugoDesk icon in the taskbar and no tabs or address bar. It's Microsoft Edge (or Google Chrome) in app mode,
  with its own profile in `%LOCALAPPDATA%\HugoDesk\app-window`, so it remembers its size and HugoDesk's own
  settings. **Closing the window stops HugoDesk** and its Hugo preview. The console window shows the server's
  messages; Ctrl+C there also stops everything;
- if HugoDesk is already running, it only brings up its window.

Choose the site directly when starting, or use a normal browser tab:

```powershell
.\start-hugodesk.ps1 -Site "C:\Projects\my-hugo-site"             # this time
.\start-hugodesk.ps1 -Site ..\my-hugo-site -Remember              # and remember it
.\start-hugodesk.ps1 -Browser                                     # a browser tab instead of the app window
```

Without Edge or Chrome, HugoDesk opens in your default browser.

**macOS / Linux:** run `./start-hugodesk.sh`. Set the site with `hugodesk.json` (below) or per run with
`HUGO_SITE=/path/to/my-hugo-site ./start-hugodesk.sh`.

**Any system:** `npm start` in the HugoDesk folder, then open <http://localhost:4321/>.

The terminal shows which site and which config file HugoDesk is editing. Press **Ctrl+C** in the terminal to stop it.

### 4. Remembering the site without the script

Copy `hugodesk.example.json` to `hugodesk.json` and set `site` to your site's folder, absolute or relative to
the HugoDesk folder:

```json
{
  "site": "../my-hugo-site"
}
```

Every other setting is optional; see [Settings file](#settings-file-hugodeskjson). Restart HugoDesk after
changing it.

### 5. Switching between websites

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
| **Dashboard** | Post and page counts, recent posts, build the site. |
| **Preview bar** | Always at the bottom of the window: **Start preview** / **Stop preview** and **Open preview** (greyed out until the preview runs), with its status and address. |
| **Posts / Pages** | Lists with **Published / Drafts / Scheduled / All posts / Pages** tabs, search, and bulk publish, unpublish or **delete** (tick posts; the Delete button turns red). Deleted items go to the trash. |
| **Post editor** | See [Writing posts](#writing-posts). |
| **Data files** | Every TOML, YAML or JSON file in `data/`, as a form built from its contents. |
| **Media** | **Site images**: the library in `static/images/` (or the folder you choose): upload, browse, delete. **Post & page images**: every image stored next to a post, grouped per post, with a filter for images the post doesn't use (safe to delete). |
| **WordPress import** | Copy posts **and pages** from a WordPress site: text, images, tags, SEO data. Pages keep their old address (also sub-pages like `/services/intune/`) and can be added to a menu straight away. Content made with page builders (Divi, Elementor…) or leftover WordPress shortcodes is pointed out. |
| **Navigation menus** | Hugo's `main` menu (with drop-downs) and any other menu your theme uses. |
| **Theme settings** | Everything under `params` in your config, as a form, plus **+ Add setting** for options from your theme's docs. |
| **Publish** | Put your changes live with Git: the branch, whether it's in sync with the remote, every changed file, a commit message box with *Push after commit*, and the recent commits. |
| **Theme** | Switch between the themes in `themes/`. Themes that support colour palettes (`palettes = true` in their `theme.toml`, palettes in `data/palettes.toml`) also get a **Colour palette** picker with a light and dark preview. |
| **Settings** | Title, base URL, language, copyright, posts per page, code highlighting, permalinks, Google Analytics ID. |
| **Add-ons** | Check which extra features your theme already has, and activate or deactivate the rest. See [Add-ons](#add-ons-extra-features-for-your-theme). Active add-ons get their own screen under **Add-ons** in the menu. |
| **Backup & restore** | Zip the whole site to a local folder and/or Azure Blob Storage, and restore it. |
| **Raw files** | Edit the config file and the data files as text (checked before saving, comments kept). |
| **Analytics** | Google Analytics 4 numbers per page, referrer, country and device, plus a **Realtime** tab. Optional. |
| **Social posts** | Schedule posts about your articles on X, Bluesky and LinkedIn (sent by GitHub Actions). Optional. |

WordPress import, Analytics, Social posts, Backup, the SEO panel and the Theme screen can be switched off (see
[Settings file](#settings-file-hugodeskjson)). At the bottom of the menu, the light / dark switch and the colour
dots change HugoDesk's own look (kept in your browser; they don't affect your website).

---

## Writing posts

**Posts → + New post** creates `content/<posts folder>/<slug>/index.md` (a folder per post, so images can sit
next to it) as a draft, and opens the editor.

**The editor**

- **Toolbar:** Undo / Redo, bold, italic, headings, lists, quote, inline code, a **Code block…** menu (PowerShell,
  JSON, Bash, YAML, XML, HTML, CSS, JavaScript, Python, C#, SQL, KQL, plain text), link, image and table.
  With the Link cards add-on there is also a **Link card** button.
- **Undo / Redo:** the buttons or **Ctrl+Z** / **Ctrl+Y** (also **Ctrl+Shift+Z**). Every toolbar action is one step.
- **Autosave:** 1.5 seconds after every change the post is saved (switch it off with **Autosave** in the top bar;
  the choice is remembered). **Ctrl+S** or **Save changes** saves straight away. Leaving the editor saves what's
  still waiting.
- **Images:** paste a screenshot (**Ctrl+V**) or drag image files into the text. They are saved in the post's
  folder (optionally converted to WebP) and HugoDesk asks for the alternative text, an optional title and caption.
- **Preview:** **Write**, **Split** or **Preview**. The preview shows code with editor colours and line numbers,
  link cards as cards, and images with their captions.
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
2. In HugoDesk, open **Site → Add-ons**. For every add-on you see a status:

   | Status | Meaning | What you can do |
   |---|---|---|
   | **Built into your theme** | Your theme already has this feature (for example its own sidebar). | Nothing to activate; use the theme's own options (usually under **Theme settings**). |
   | **Already in your site** | Your website has its own version in `layouts/`. | HugoDesk leaves it alone. |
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
| **Link cards** | A link shown as a card with the page's image, title and description. | In the editor, click **Link card** and paste an address. HugoDesk reads the page, saves its preview image next to your post and inserts `{{< link-card url="…" title="…" … >}}`, which you can edit. |
| **Images & captions** | Images in posts centred (at most 75% wide, full width on phones), a caption underneath, click to enlarge. | Captions: fill in **Caption** when inserting an image, or write `{caption="…"}` on the line directly under the image. |
| **Sidebar** | A sidebar next to your content with **About me**, **Recommendations** (the first few, with a **More** link to a **links page** that lists all of them) and **Latest posts**. | Open **Add-ons → Sidebar**: fill in the About box, add recommendations (paste a link: the title and icon are fetched for you), choose how many show in the sidebar and on which pages the sidebar appears. The links page is `content/links.md`; add it to a menu if you like. Per post: **Options → Table of contents in the sidebar** shows only that post's table of contents there, highlighting the section being read. |
| **Top bar** | A slim bar above everything with a short message, a few links and social icons. | Open **Add-ons → Top bar**: write the message (Markdown links allowed), add social links (LinkedIn, X, Bluesky, GitHub…), pick colours. For links in the bar, add a menu named `top` under **Navigation menus**. |
| **Speaking page** | `content/speaking.md`: your talks, upcoming (highlighted) and past, with event, location, abstract and links to slides and recordings. | Add talks under **Add-ons → Speaking sessions**. Future dates show under "Upcoming" automatically. Add the page to your main menu under **Navigation menus** (page `/speaking`). |
| **Events page** | `content/events.md`: events you organise, upcoming with a **Register** button, past with recording, slides and photos. | Add events under **Add-ons → Events**, then add `/events` to a menu. |
| **Maintenance mode** | One switch that shows a maintenance page for **every** address of your live site, and puts it back online. | Only for sites on **Azure Static Web Apps** that deploy from Git. Open **Add-ons → Maintenance mode**, set the text, and use the red button. HugoDesk commits and pushes only the maintenance files; the change is live a few minutes after the deployment. |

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
  **Publish** screen (menu **Site → Publish**), check the changed files, write a short message and click **Commit**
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
| `preset` | `"generic"` | `"generic"` for any theme. `"beacon"` adds the screens made for the Beacon theme (see [Presets](#presets)). |
| `postsSection` | from `params.mainSections`, else `"posts"` | Folder(s) in `content/` that hold your blog posts, e.g. `"blog"` or `["blog", "news"]`. New posts go into the first one. |
| `mediaFolder` | `"images"` | Folder in `static/` used by the media library and image uploads. |
| `frontMatter` | from `archetypes/default.md`, else the config format | Format for **new** files: `"toml"`, `"yaml"` or `"json"`. Existing files always keep their own format. |
| `analyticsIdKey` | `"services.googleAnalytics.id"` | Where the Google Analytics Measurement ID is stored in your config. Change it if your theme reads it elsewhere (e.g. `"params.googleAnalytics"`). |
| `port` | `4321` | Port for HugoDesk itself (or the `CMS_PORT` environment variable). The Windows start script uses the next free port when it's taken. |
| `hugoPort` | `1313` | Port for the Hugo preview (or `HUGO_PORT`). Same as above. |
| `features` | all `true` | Switch screens off: `wordpress`, `analytics`, `social`, `backup`, `seo`, `themes`. For example `{ "social": false, "wordpress": false }`. |

Restart HugoDesk after changing `hugodesk.json`.

### Presets

- **`generic`** (default) works with any theme. The post editor shows Hugo's own front matter fields (title, date,
  draft, slug, tags, categories, description, aliases). Every other field your theme uses, such as `cover.image`,
  `author` or `series`, shows under **Other front matter**. Use **+ Add field** there to add new ones; use a dot
  for nested fields, e.g. `cover.image`. Extra features come from [add-ons](#add-ons-extra-features-for-your-theme).
- **`beacon`** is for sites built on the Beacon theme that HugoDesk was first made for. It adds the About page,
  Speaking sessions, Events, Header & top bar, Sidebar and Footer screens for that theme's own features. It also
  adds the featured image fields, the post options and the styled "Box…" callouts in the editor. Don't use it with
  other themes.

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
| TOML, JSON | The file is rewritten neatly. The comment block at the very top is kept; comments further down are dropped. |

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
  Google Cloud service account with read access to that property.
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

Replace the program files (`*.js`, `*.mjs`, `public/`, `addons/`, `package*.json`, the start scripts) with the
new version and run `npm install` again. Keep your `hugodesk.json`, the `*-settings.json` files and the
`backups/`, `trash/` and `social-queue/` folders. After an update, open **Add-ons** and click **Check and update
placement** if you use add-ons; to get newer versions of an add-on's files, deactivate and activate it again
(your settings and content are kept).

## Troubleshooting

| Problem | Fix |
|---|---|
| HugoDesk opens with the welcome screen instead of my website | It didn't find a website (first start, or the folder moved). Choose it there, or start with `-Site "C:\path\to\site"`, or set `site` in `hugodesk.json`. The folder must contain `hugo.toml`, `hugo.yaml`, `hugo.json` (or `config.*`), directly or in `config/_default/`. |
| *Port 4321 is already in use* | The Windows start script picks the next free port by itself. With `npm start`, set `"port": 4322` in `hugodesk.json`. |
| My posts show up as Pages | Your posts are in another folder than `params.mainSections` says. Set `postsSection` in `hugodesk.json`. |
| **Start preview** does nothing | Hugo is not on your `PATH`. Run `hugo version` in a terminal to check. **Show preview log** on the dashboard shows Hugo's output. |
| A post shows *Could not read the front matter* | The front matter has a syntax error. Open the file in a text editor and fix it; HugoDesk won't save over a file it cannot read. |
| A field my theme needs is missing | Add it under **Other front matter → + Add field** (posts) or **Theme settings → + Add setting** (config). |
| An add-on can't be activated: *Add-ons need Hugo 0.146 or newer* | Update Hugo (`winget upgrade Hugo.Hugo.Extended` or from gohugo.io) and restart HugoDesk. |
| An add-on says *Built into your theme* but I want the add-on | HugoDesk never replaces a feature your theme already has, so the two can't get in each other's way. Use the theme's own feature and its options (see the theme's README and **Theme settings**). |
| The sidebar or top bar doesn't appear | Check **Add-ons → How add-ons are placed in your theme** for a message; click **Check and update placement**. Also check that the add-on's settings have content (an empty About box is hidden). |
| The add-ons look wrong after a theme update | **Add-ons → Check and update placement**. |
| Changes don't show on the live site | HugoDesk only edits files. Build and publish your site (see [Publishing your site](#publishing-your-site)), including the add-on files. |
