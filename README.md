# HugoDesk: what it is and what it can do for you

![HugoDesk](public/img/hugodesk-logo-color.png)

**HugoDesk is a friendly control panel for your Hugo website.** You write posts, add images, change menus and
settings, and publish your site, all from clear screens instead of text files and command lines.

It runs **on your own computer** and opens in its own window. There is no account to create, no subscription and
no online service in between: HugoDesk edits the files of your website directly, just like you would by hand.

> Looking for installation steps? See the [installation instructions](InstallInstructions.md). This page explains
> what HugoDesk does and how it feels to use it.

---

## Who it's for

- **Bloggers and writers** with a Hugo website who'd rather write than edit Markdown and config files.
- **People moving from WordPress** who want the comfort of a dashboard and editor, with the speed and security of a
  static website.
- **Developers** who set up a Hugo site for someone else: hand over HugoDesk, and they can manage the content
  themselves without touching code.

You don't need to know Hugo's file structure, TOML or YAML. HugoDesk shows everything as forms, lists and buttons.

---

## How it works, in short

1. **Start HugoDesk.** It opens in its own app window, titled *HugoDesk | Your local CMS*.
2. **Choose your website** the first time. A welcome screen lets you pick the website folder in File Explorer, or
   click one of the Hugo websites it finds for you. From then on HugoDesk opens that website straight away.
3. **Work on your site.** Write posts, upload images, change the menu… Everything is saved in your website's
   own files.
4. **Preview** your changes in the browser with one click, exactly as they will look online.
5. **Publish.** Commit and push your changes with Git, and your host puts them live.

Close the HugoDesk window when you're done; HugoDesk stops by itself.

---

## What you can do

### ✍️ Write and manage content

| Feature | What it means for you |
|---|---|
| **Comfortable editor** | Write with a compact toolbar of icon buttons (bold, a Heading menu for H1–H5, lists, quotes, tables, links) and see a live preview next to your text. **Find & Replace** (Ctrl+F / Ctrl+H) highlights every match, with match case, whole words and regular expressions. |
| **Autosave** | Your post is saved automatically a moment after every change. Turn it off with one switch if you prefer saving yourself. |
| **Undo and redo** | Made a mistake? Undo it, including toolbar actions and pasted images (Ctrl+Z / Ctrl+Y). |
| **Images by paste or drag** | Paste a screenshot or drag a photo straight into your post. It's stored with the post, made lighter automatically, and HugoDesk asks for a description for screen readers and search engines. |
| **Code blocks** | Pick the language (PowerShell, JSON, Bash, YAML…) from a menu; the preview shows it in editor colours with line numbers. |
| **Links** | Add a link with its address and text in a small dialog, and choose to open it in a new tab (with the Links in a new tab add-on). |
| **Link cards** | Paste a link and turn it into a card with the page's image, title and description (with the Link cards add-on). |
| **Drafts and scheduling** | Keep posts as drafts until they're ready, or set a future date to publish them later. The Today button next to the publish date sets it to now. |
| **SEO help** | A checklist, a Google preview and a social media preview help your posts get found and shared. |
| **Posts and pages lists** | Tabs for Published, Drafts, Scheduled, All posts and Pages, with search. Tick several posts to publish, unpublish or delete them at once. |
| **Safe deleting** | Deleted posts, pages and images go to a trash folder, so you can always get them back. |

### 🖼️ Images and media

- **Site images**: a library for logos and images you use on many pages: upload, browse, copy the address, delete.
- **Post & page images**: see every image stored next to your posts, grouped per post, and find images a post no
  longer uses, so you can clean up.

### 🧭 Layout and settings

- **Navigation menus**: build your main menu (with drop-downs) and any other menu, with ↑ ↓ to reorder.
- **Theme settings**: your theme's options as a form, so you don't have to edit the config file.
- **Theme**: switch between the themes in your website, and pick a **colour palette** when your theme offers them.
- **Settings**: title, web address, language, URL structure, analytics ID and more.
- **Raw files**: for the curious: edit the config and data files as text, with a safety check before saving, and your
  website's own templates (`layouts/…`), opened from **Plugins**.

### 🧩 Add-ons: extra features for any theme

Many Hugo themes are plain. Add-ons give them extra features **without changing the theme**, so updating your
theme never removes them, and deactivating an add-on cleanly takes it away again.

HugoDesk first **checks what your theme already has**. A feature your theme already offers is marked *Built into
your theme* and is left alone, a feature your website already has its own version of is marked *Already in your
  site*; the rest can be activated with one click. For both, **Plugins** has buttons to the screens where HugoDesk
  manages your theme's or your own version (for example **Sidebar** or **Header & top bar** for the Beacon theme,
  the editor's tools, or **Theme settings**).

| Add-on | What you get |
|---|---|
| **Code blocks** | Code with colours, line numbers, a language label and a Copy button. |
| **Link cards** | Links shown as attractive cards. |
| **Links in a new tab** | Tick *Open in a new tab* when you add a link, so visitors keep your page open. |
| **Images & captions** | Centred images with captions and an optional frame (phone, tablet, browser window, border); click to see them larger. |
| **Sidebar** | About me, your recommended websites (with a page listing all of them) and your latest posts. A long post can show just its table of contents in the sidebar, highlighting where the reader is. |
| **Top bar** | A slim bar above your site with the date and time, a few links, a message and your social media icons. |
| **Speaking page** | Your talks, upcoming and past, with slides and recordings, and buttons to your Sessionize and run.events speaker profiles. |
| **Events page** | Events you organise, with a Register button for upcoming ones. |
| **Tools page** | The tools you built, with their number at the top, each in a card with its logo, a short description, a Free or Paid label and buttons to its GitHub repository and README. |
| **Cookie consent** | A cookie banner that asks visitors before Google Analytics (and optionally Google Tag Manager) is used: both only start after *Accept*, and visitors can change their choice later. |
| **Google AdSense** | Ads from your AdSense account: a card in the sidebar, ads in posts where you want them, and optionally Auto ads. Creates `ads.txt` for you. |
| **Maintenance mode** | One switch to show a "we'll be right back" page on your live site, and another to bring it back online. |
| **Share buttons & author card** | Only listed when your theme or website has its own share and author card templates: each post then gets switches to turn them off in its Options. |

You can pick an accent colour so the add-ons match your website. They also follow your visitors' light or dark mode.
When a newer HugoDesk brings a newer version of an add-on, **Plugins** shows *Update available*: one click updates
it, and files you changed yourself are kept.

### 🚀 Preview and publish

- **Preview**: start the Hugo preview with one click in the bar at the bottom, then **Open preview** to see your
  site (including drafts) in the browser. It updates as you save.
- **Build**: create the finished website files when you upload them yourself.
- **Publish**: a dedicated screen shows which files changed, whether you're in sync with GitHub, and your recent
  changes. Write a short message, click **Commit**, and your changes go live through your host.

### 📈 Extras (optional)

- **Analytics**: see your visitors from Google Analytics 4 right inside HugoDesk, per post, per country and per
  device, plus a **Realtime** view of who's reading now.
- **Social posts**: schedule posts about your articles on X, Bluesky and LinkedIn.
- **WordPress import**: bring your posts and pages over from WordPress, including images, tags, SEO settings and
  old addresses (so existing links keep working).
- **Backup & restore**: zip your whole website to a folder on your computer and/or to Azure, and restore it when needed.

Don't need some of these? They can be switched off, so the menu only shows what you use.

---

## Designed to be pleasant to use

| Experience | How HugoDesk handles it |
|---|---|
| **Feels like an app** | Opens in its own window with its own icon (on a white background) in the taskbar: no browser tabs, no address bar. On Windows that window uses Microsoft Edge WebView2, so no browser is opened at all. Prefer a normal browser tab? That's an option too. |
| **Easy first start** | A welcome screen helps you pick your website; HugoDesk remembers it for next time. |
| **Several websites** | Click the website name under the logo to switch to another website, open a recent one, or choose a folder. **Clear website info** makes HugoDesk forget them all and start fresh. |
| **Preview always at hand** | A bar at the bottom of the window shows whether the preview runs, with **Start preview** and **Open preview** buttons. |
| **Light or dark** | Follow your computer's setting, or choose Light or Dark yourself. |
| **Find anything fast** | The menu follows the way you work (Content, Site & design, Publish, Insights, Tools, Help & about), and **Ctrl+K** jumps to any screen, post or page by typing a few letters. |
| **Your config stays yours** | Settings screens change only what you edit in your config and data files, so your comments and the order of your settings stay as they are. |
| **Never lose work** | Autosave, undo / redo, a backup before every change and a trash folder for anything deleted. |
| **Clear feedback** | Short messages confirm what happened ("Saved", "3 posts published"), and red buttons warn before anything is deleted. |
| **Plain language** | Every screen explains what it does and where things are saved, without jargon. |
| **Fits your theme** | Works with any Hugo theme. Fields your theme needs can be added to posts with one click. |
| **No surprises online** | Nothing goes live until you publish. You can preview everything first. |

---

## Your website stays yours

- **Your files, your computer.** HugoDesk edits the same files you would edit by hand. There's no database and no
  online account; your website stays a normal Hugo website that also works without HugoDesk.
- **Only your computer can reach it.** HugoDesk doesn't open itself to your network or the internet.
- **Secrets stay out of your website.** Passwords and keys for Analytics, social media or backups are kept in
  HugoDesk's own settings folder, never in your website's files.
- **Undo is always possible.** Every change makes a backup first, and deleted items go to the trash.

---

## What HugoDesk is not

- **Not a website host.** You still publish to your own host (for example GitHub Pages, Netlify or Azure Static
  Web Apps). HugoDesk helps you get your changes there.
- **Not a theme designer.** It works with the theme you have; add-ons add features, they don't redesign your site.
- **Not a multi-user system.** It's made for one person on their own computer. Several people can each run
  HugoDesk and publish through Git.

---

## Getting started

On Windows, three steps and no commands:

1. **Download** HugoDesk: on this GitHub page, click **Code → Download ZIP**.
2. **Unpack** the zip (right-click → **Extract All…**), next to your website's folder.
3. **Start** it: right-click **`start-hugodesk.ps1`** → **Run with PowerShell**. Prefer a double-clickable `HugoDesk.exe`
   with the logo? Run `launcher\build-launcher.ps1` once to make it; it starts the same script.

The first start installs what HugoDesk needs: it offers to install Node.js when it's missing, and its system check
installs Git with one click. Then choose your website on the welcome screen, and start writing.

You need **Hugo** (*extended* edition, 0.146 or newer) and an existing Hugo website; HugoDesk doesn't create one yet. The
[installation instructions](InstallInstructions.md) have the details, macOS and Linux, and help when something
doesn't work.

## License

HugoDesk is free and open source under the [MIT License](LICENSE): you may use, copy, change and share it, as
long as the license notice stays with it. In HugoDesk, the **Help & about** section (at the bottom of the
menu) shows the **Version** and the **MIT License**; the version is also shown at the bottom of the menu. Like HugoDesk? **Support HugoDesk** in that section lets you buy
me a coffee.
