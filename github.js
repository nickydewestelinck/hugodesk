// GitHub Actions of the website's repository (Site publish → GitHub Actions).
//   - The repository: the GitHub address of the site's "origin" remote.
//   - Reading: through the GitHub CLI (gh) when it is installed and signed in, which also works for private
//     repositories; otherwise GitHub's public API, which only answers for public repositories.
//   - Signing in is done by you, in gh's own sign-in (a console window and GitHub's page in the browser):
//     HugoDesk never reads or stores a password or token itself.
import { spawn } from 'node:child_process';

function exec(cmd, args, { cwd, timeout = 30000 } = {}) {
  return new Promise(resolve => {
    let out = '', err = '';
    const p = spawn(cmd, args, { cwd, windowsHide: true, shell: false, env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' } });
    const t = setTimeout(() => p.kill(), timeout);
    p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (err += d));
    p.on('error', e => { clearTimeout(t); resolve({ code: -1, out, err: e.message, missing: e.code === 'ENOENT' }); });
    p.on('close', code => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

/** https://github.com/owner/repo(.git) or git@github.com:owner/repo(.git) → { owner, repo } */
export function parseGitHub(url) {
  const m = String(url || '').trim().match(/github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? { owner: m[1], repo: m[2] } : null;
}

export class GitHub {
  constructor({ root }) { this.root = root; }

  /** { owner, repo, url } of the site's origin remote, or null when it is not on GitHub */
  async repo() {
    const r = await exec('git', ['remote', 'get-url', 'origin'], { cwd: this.root, timeout: 8000 });
    const gh = r.code === 0 ? parseGitHub(r.out) : null;
    return gh && { ...gh, url: `https://github.com/${gh.owner}/${gh.repo}` };
  }

  /** gh: { installed, signedIn, account } */
  async cli() {
    const v = await exec('gh', ['--version'], { timeout: 8000 });
    if (v.code !== 0) return { installed: false, signedIn: false };
    const s = await exec('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 15000 });
    const account = (s.out + s.err).match(/account\s+(\S+)/i)?.[1] || (s.out + s.err).match(/as\s+(\S+)/i)?.[1] || '';
    return { installed: true, signedIn: s.code === 0, account };
  }

  /**
   * The latest workflow runs: { repo, via: 'gh' | 'public', runs: [...], workflows: [...] }, or { repo, needsSignIn }
   * when the repository is private and gh is missing or not signed in.
   */
  async runs({ perPage = 30 } = {}) {
    const repo = await this.repo();
    if (!repo) return { repo: null };
    const cli = await this.cli();
    const path = `repos/${repo.owner}/${repo.repo}/actions/runs?per_page=${perPage}`;
    let data = null, via = '';
    if (cli.signedIn) {
      const r = await exec('gh', ['api', path, '-H', 'Accept: application/vnd.github+json']);
      if (r.code === 0) { data = JSON.parse(r.out); via = 'gh'; }
      else if (/404|Not Found/i.test(r.err)) return { repo, cli, notFound: true, error: `GitHub can't find ${repo.owner}/${repo.repo} for ${cli.account || 'this account'}: does it have access?` };
      else return { repo, cli, error: r.err.trim().split('\n').pop() || 'gh api failed' };
    } else {
      const res = await fetch(`https://api.github.com/${path}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'HugoDesk' } }).catch(e => ({ ok: false, status: 0, e }));
      if (res.ok) { data = await res.json(); via = 'public'; }
      else if (res.status === 404) return { repo, cli, needsSignIn: true }; // private repository
      else if (res.status === 403) return { repo, cli, needsSignIn: true, rateLimited: true };
      else return { repo, cli, error: res.e ? res.e.message : `GitHub answered ${res.status}` };
    }
    const runs = (data.workflow_runs || []).map(w => ({
      id: w.id, number: w.run_number, workflow: w.name, title: w.display_title || w.head_commit?.message?.split('\n')[0] || '',
      status: w.status, conclusion: w.conclusion, branch: w.head_branch, event: w.event, sha: (w.head_sha || '').slice(0, 7),
      actor: w.actor?.login || '', created: w.created_at, started: w.run_started_at || w.created_at, updated: w.updated_at, url: w.html_url,
    }));
    return { repo, cli, via, runs, total: data.total_count || runs.length };
  }

  /**
   * Sign in to GitHub with gh: opens gh's own sign-in in a console window (Windows), which shows a one-time code and
   * opens GitHub's page in the browser. Elsewhere: returns the command to run in a terminal.
   */
  async signIn() {
    const cli = await this.cli();
    if (!cli.installed) throw Object.assign(new Error('Install the GitHub CLI first (General → System check).'), { status: 400 });
    const command = 'gh auth login --hostname github.com --web --git-protocol https';
    if (process.platform !== 'win32') return { opened: false, command };
    // One command line, passed to cmd as written: Node would otherwise escape the quotes around the window title as \"…\",
    // which cmd doesn't understand, so start took "in" (from "Sign in…") as the program to run.
    const line = `/d /c start "Sign in to GitHub" cmd /k "${command} && echo. && echo Signed in: you can close this window and go back to HugoDesk."`;
    spawn('cmd.exe', [line], { detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: true }).unref();
    return { opened: true, command };
  }
}
