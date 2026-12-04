# Releasing a new version of HugoDesk

How versions of HugoDesk are kept and published. Old versions are never copied into folders: every version is a
**Git tag** (a permanent name on one commit, like `v1.0`) and a **GitHub Release** (a page with the notes and the
portable download). The code always lives in the same place, on `main`; Git keeps every old version.

| What | Where | Example |
|---|---|---|
| The version number | `package.json` → `"version"` | `1.1.0` (shown as 1.1) |
| What changed | `CHANGELOG.md`, newest version at the top | `## 1.1 (15 January 2027)` |
| The exact code of a version | a Git tag | `v1.1` |
| The download for users | a GitHub Release with the portable zip | `HugoDesk-portable-v1.1.zip` |

All commands below are for **PowerShell**, run in the HugoDesk folder (`C:\temp\HugoDesk\hugodesk`). In VS Code:
**Terminal → New Terminal**.

---

## Contents

1. [Version numbers](#1-version-numbers)
2. [One-time setup](#2-one-time-setup)
3. [The first release: 1.0](#3-the-first-release-10)
4. [Every next release](#4-every-next-release)
5. [Fixing an old version](#5-fixing-an-old-version)
6. [Looking at or using an old version](#6-looking-at-or-using-an-old-version)
7. [Undoing a mistake](#7-undoing-a-mistake)
8. [Checklist](#8-checklist)

---

## 1. Version numbers

HugoDesk uses three numbers: **major.minor.patch**.

| Change | Example | When |
|---|---|---|
| **Patch** | 1.0 → 1.0.1 | Only fixes, nothing new |
| **Minor** | 1.0 → 1.1 | New features; everything that worked keeps working |
| **Major** | 1.x → 2.0 | Big changes: settings, files or screens that work differently, something removed |

In `package.json` the number always has three parts (`1.1.0`); HugoDesk and the portable build show `1.1.0` as
**1.1**, and `1.0.1` stays **1.0.1**. Tags are written with a `v` and the short form: `v1.0`, `v1.1`, `v1.0.1`.

---

## 2. One-time setup

### 2.1 Install the GitHub CLI

The GitHub CLI (`gh`) creates releases from the terminal. Install it with one of these:

- In HugoDesk: **General → System check**, *GitHub CLI*, **Install**.
- Or in PowerShell:

  ```powershell
  winget install --id GitHub.cli
  ```

Close and reopen the terminal afterwards, so it finds `gh`. Check:

```powershell
gh --version
```

### 2.2 Sign in to GitHub

```powershell
gh auth login
```

Answer: **GitHub.com** → **HTTPS** → **Yes** (authenticate Git) → **Login with a web browser**. Copy the code it
shows, press Enter, paste the code in the browser and approve. Check:

```powershell
gh auth status
```

> Prefer the website? Every `gh` step below also has a **"On the GitHub website"** alternative, so the CLI is
> optional.

### 2.3 Check that the portable build works

The portable build needs Node.js and the packages:

```powershell
npm install
.\build-portable.ps1 -NoZip
```

This should end with `Folder ready: …\dist\HugoDesk-portable-v1.0`. (`dist\` is not stored in Git.)

---

## 3. The first release: 1.0

### 3.1 Decide which commit is 1.0

There are two reasonable choices:

| | Option A (recommended) | Option B |
|---|---|---|
| **v1.0 is** | the current state (after committing today's work) | the first upload, commit `5323ace` ("Upload versie 1.0") |
| **Then** | `CHANGELOG.md` stays as it is | today's state becomes **v1.1**; the 1.0 section of `CHANGELOG.md` must be split into 1.0 and 1.1 |
| **Why** | `package.json` still says 1.0.0 and the changelog describes everything as 1.0; the portable v1.0 was built from it | the version history then shows how HugoDesk grew |

The steps below follow **option A**. For option B, see [3.7](#37-option-b-tag-the-first-upload-as-10).

### 3.2 Commit everything that belongs in 1.0

See what has changed:

```powershell
git status
```

Everything listed should belong in the release. Never commit your own settings: `.gitignore` keeps them out
(`analytics-settings.json`, `sites.json`, `maintenance-settings.json`, `backups\`…), so they don't show up here. If
one of them does show up, stop and add it to `.gitignore` first.

```powershell
git add -A
git commit -m "HugoDesk 1.0: changelog, About HugoDesk pages"
git push
```

### 3.3 Check the version number

```powershell
(Get-Content package.json -Raw | ConvertFrom-Json).version
```

This must say `1.0.0`. In `CHANGELOG.md` the top version must be `## 1.0 (…)`.

### 3.4 Create the tag

```powershell
git tag -a v1.0 -m "HugoDesk 1.0"
git push origin v1.0
```

- `-a` makes an *annotated* tag: it stores who made it, when, and the message. Always use this for releases.
- A tag is **not** pushed with `git push`; it always needs `git push origin <tag>`.

Check:

```powershell
git tag -l
git show v1.0 --stat
```

### 3.5 Build the portable version

```powershell
.\build-portable.ps1
```

Result:

- `dist\HugoDesk-portable-v1.0\`, the folder (test it: start `HugoDesk.exe` in it once);
- `dist\HugoDesk-portable-v1.0.zip`, the download for the release.

### 3.6 Create the GitHub Release

First put the notes of this version in a file. This takes the `## 1.0` section out of `CHANGELOG.md`:

```powershell
$version = '1.0'
$text = Get-Content CHANGELOG.md -Raw
if ($text -match "(?s)\n## $([regex]::Escape($version)) .*?(?=\n## |\z)") {
  ($Matches[0].Trim() -replace '^## .*\r?\n', '').Trim() | Set-Content "$env:TEMP\hugodesk-notes.md" -Encoding UTF8
  Write-Host "Notes ready: $env:TEMP\hugodesk-notes.md"
} else { Write-Warning "No '## $version' section found in CHANGELOG.md" }
```

**With the GitHub CLI:**

```powershell
gh release create v1.0 "dist\HugoDesk-portable-v1.0.zip" `
  --title "HugoDesk 1.0" `
  --notes-file "$env:TEMP\hugodesk-notes.md" `
  --verify-tag
```

- `--verify-tag` stops if the tag isn't on GitHub yet (forgot step 3.4).
- Add `--draft` to check the release on GitHub first; publish it there with **Publish release**.

**On the GitHub website** (instead of the command above):

1. Go to `https://github.com/nickydewestelinck/hugodesk/releases` → **Draft a new release**.
2. **Choose a tag**: `v1.0`.
3. **Release title**: `HugoDesk 1.0`.
4. **Description**: paste the contents of `hugodesk-notes.md` (or the 1.0 section of `CHANGELOG.md`).
5. Drag `dist\HugoDesk-portable-v1.0.zip` into **Attach binaries**.
6. Tick **Set as the latest release** → **Publish release**.

Check: `https://github.com/nickydewestelinck/hugodesk/releases` shows **HugoDesk 1.0** with the zip and GitHub's
own *Source code (zip)* and *Source code (tar.gz)* of exactly that version.

### 3.7 Option B: tag the first upload as 1.0

Only if you chose option B in [3.1](#31-decide-which-commit-is-10):

1. Tag the first upload (a tag can point at any older commit):

   ```powershell
   git tag -a v1.0 5323ace -m "HugoDesk 1.0"
   git push origin v1.0
   ```

2. Build the portable version **of that commit**, in a separate folder, so your work folder is not touched:

   ```powershell
   git worktree add ..\hugodesk-v1.0 v1.0
   cd ..\hugodesk-v1.0
   npm install
   ```

   That commit has no `build-portable.ps1` yet: the portable version only exists from 1.1, so release 1.0
   **without** a zip (GitHub's source code zip is still attached). Go back and remove the extra folder:

   ```powershell
   cd ..\hugodesk
   git worktree remove ..\hugodesk-v1.0
   ```

3. Create the 1.0 release without a file: `gh release create v1.0 --title "HugoDesk 1.0" --notes "First release." --verify-tag --latest=false`.
4. Split `CHANGELOG.md` into `## 1.1` (everything after the first upload) and `## 1.0`, set `package.json` to
   `1.1.0`, and follow [4. Every next release](#4-every-next-release) for 1.1.

---

## 4. Every next release

Example: going from 1.0 to **1.1**.

### 4.1 While developing

Work on `main` as usual. For a larger feature you can use a branch, and merge it when it's done:

```powershell
git switch -c feature/site-health      # a new branch for the feature
# … work, commit …
git switch main
git merge feature/site-health
git branch -d feature/site-health      # remove the branch; the commits stay
git push
```

Keep `CHANGELOG.md` up to date as you go: add a line under a new `## 1.1 (unreleased)` section each time you finish
something. That is much easier than remembering everything on release day.

### 4.2 Update the changelog

At the top of `CHANGELOG.md`, just under the comment with the template:

```markdown
## 1.1 (15 January 2027)

### New
- **Site health check**: broken links, missing descriptions and images without alt text in one list.

### Improved
- **Tags**: rename and merge tags across all posts.

### Fixed
- The website dropdown no longer shows "falsefalse".
```

Write for users: what they can do now, not which file changed.

### 4.3 Set the version number

In `package.json`:

```json
"version": "1.1.0",
```

Or let npm do it (it changes `package.json` and `package-lock.json`, without making a commit or tag):

```powershell
npm version 1.1.0 --no-git-tag-version
```

### 4.4 Commit, tag and push

```powershell
git add -A
git commit -m "HugoDesk 1.1"
git tag -a v1.1 -m "HugoDesk 1.1"
git push
git push origin v1.1
```

### 4.5 Build and release

```powershell
.\build-portable.ps1
```

Make the notes file as in [3.6](#36-create-the-github-release) with `$version = '1.1'`, then:

```powershell
gh release create v1.1 "dist\HugoDesk-portable-v1.1.zip" `
  --title "HugoDesk 1.1" `
  --notes-file "$env:TEMP\hugodesk-notes.md" `
  --verify-tag
```

The 1.0 release stays on GitHub, with its own zip: nothing is ever overwritten.

---

## 5. Fixing an old version

Only needed when people still use an older version that must get a fix, for example 1.x after 2.0 is out. As long
as everyone can simply update to the newest version, skip this: fix it on `main` and release a new version.

Example: a fix for 1.1 while `main` is already on 2.0.

```powershell
# 1. A branch for the 1.x line, starting at the last 1.x tag (only the first time)
git switch -c release/1.x v1.1

# 2. Make the fix and commit it
git commit -am "Fix: …"

# 3. Version 1.1.1: package.json and CHANGELOG.md (## 1.1.1 …), then commit and tag
npm version 1.1.1 --no-git-tag-version
git commit -am "HugoDesk 1.1.1"
git tag -a v1.1.1 -m "HugoDesk 1.1.1"
git push -u origin release/1.x
git push origin v1.1.1

# 4. Build and release; --latest=false keeps 2.0 marked as the newest release
.\build-portable.ps1
gh release create v1.1.1 "dist\HugoDesk-portable-v1.1.1.zip" --title "HugoDesk 1.1.1" `
  --notes-file "$env:TEMP\hugodesk-notes.md" --verify-tag --latest=false

# 5. Back to the newest version
git switch main
```

Does `main` need the same fix? Copy that one commit over: `git cherry-pick <commit id>` (the ID is shown by
`git log release/1.x --oneline`).

---

## 6. Looking at or using an old version

| I want to… | Command |
|---|---|
| see all versions | `git tag -l` |
| see what changed between two versions | `git log v1.0..v1.1 --oneline` |
| see which files changed | `git diff v1.0 v1.1 --stat` |
| open an old version next to the current one | `git worktree add ..\hugodesk-v1.0 v1.0` (remove it later with `git worktree remove ..\hugodesk-v1.0`) |
| download an old version | `https://github.com/nickydewestelinck/hugodesk/releases`: every release has its zip |

`git worktree` puts the old version in a separate folder, so your work folder, your settings and `node_modules`
are untouched. Avoid `git checkout v1.0` in your work folder: that switches all your files to the old version.

---

## 7. Undoing a mistake

**Wrong tag, not pushed yet:**

```powershell
git tag -d v1.1
```

**Wrong tag, already pushed** (do this right away, before others download it):

```powershell
git tag -d v1.1
git push origin --delete v1.1
```

**Wrong release:** `gh release delete v1.1` (or on GitHub: the release → **Delete**). This removes the release
page and its files, not the tag. Then fix the problem, and tag and release again.

**Forgot a file in the release:**

```powershell
gh release upload v1.1 "dist\HugoDesk-portable-v1.1.zip" --clobber
```

`--clobber` replaces a file with the same name.

**Release notes wrong:** `gh release edit v1.1 --notes-file "$env:TEMP\hugodesk-notes.md"`, or on GitHub: the
release → **Edit**.

> Once a version has been downloaded, don't change what's in it. Release a new version (1.1.1) instead: people must
> be able to trust that v1.1 is always the same.

---

## 8. Checklist

Copy this into the release's issue or a note, and tick it off:

```text
[ ] Everything for this version is merged into main (git status: clean)
[ ] CHANGELOG.md: new section "## x.y (date)" with New / Improved / Fixed
[ ] package.json: "version" set (x.y.0)
[ ] Committed and pushed
[ ] Tag vx.y made and pushed (git push origin vx.y)
[ ] .\build-portable.ps1 run; HugoDesk.exe from dist\ started once and works,
    and the bottom of its menu shows the new version (HugoDesk vx.y)
[ ] Notes file made from CHANGELOG.md
[ ] GitHub Release vx.y with the zip; marked as latest
[ ] Release page checked on GitHub
```
