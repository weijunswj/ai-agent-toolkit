'use strict';

// Toolkit needs Bash, which Git for Windows brings. GitBash finds it; GitBashSetup is setup's step
// for a computer without it: one question for the owner, and the install on their yes. File checks,
// program starts, the environment and the platform are passed in.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const INSTALL_FLAG = '--install-git-bash';
const INSTALL_PAGE = 'https://git-scm.com/install/windows';
const INSTALL_ARGS = Object.freeze(['install', '--id', 'Git.Git', '-e', '--source', 'winget', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity']);
const INSTALL_TIMEOUT_MS = 15 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 10 * 1000;
// Where Bash sits in a Git for Windows folder, then in an MSYS2 one.
const BASH_PLACES = Object.freeze([['bin', 'bash.exe'], ['usr', 'bin', 'bash.exe']]);
// git.exe sits one to three folders below Git's own: cmd, bin, ucrt64\bin, ucrt64\libexec\git-core.
const GIT_DEPTH = 3;
// Git's own record of its folder. Windows keeps one for 64-bit and one for 32-bit programs.
const REGISTRY_READS = Object.freeze([['HKCU'], ['HKLM', '/reg:64'], ['HKLM', '/reg:32']]);

function isFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}
function realPath(file) {
  try { return fs.realpathSync(file); } catch { return file; }
}
// Windows reads variable names without case; an environment copied into a plain object does not.
function variable(env, name) {
  const key = Object.keys(env).find((entry) => entry.toUpperCase() === name.toUpperCase());
  return key === undefined ? '' : String(env[key] || '');
}

class GitBash {
  #env; #named; #platform; #isFile; #realPath; #run;
  // `named` is a Bash the person named in the app's own settings, when the caller knows one.
  constructor({ env = process.env, named = '', platform = process.platform, files = {}, run = spawnSync } = {}) {
    this.#env = env;
    this.#named = named;
    this.#platform = platform;
    this.#isFile = files.isFile || isFile;
    this.#realPath = files.realPath || realPath;
    this.#run = run;
  }

  // { bash, gitOnPath }: the Bash program or '' when this computer has none, and whether programs
  // started from here can run git. It never looks for `bash` on PATH: Windows keeps two files of that
  // name that only start WSL. Elsewhere than Windows, Bash comes with the system and is not checked.
  find() {
    if (this.#platform !== 'win32') return { bash: 'bash', gitOnPath: true };
    const gits = this.#gitsOnPath();
    for (const file of this.#candidates(gits)) if (this.#isFile(file)) return { bash: file, gitOnPath: gits.length > 0 };
    return { bash: '', gitOnPath: gits.length > 0 };
  }

  // Cheapest first, each read only when the ones before it found nothing: file checks, then Git's own
  // answer, then its registry record.
  *#candidates(gits) {
    for (const git of gits) yield* this.#above(git);
    for (const folder of this.#usualFolders()) yield* this.#inside(folder);
    yield* this.#namedBash();
    for (const git of gits) yield* this.#above(this.#programFolder(git));
    for (const read of REGISTRY_READS) yield* this.#inside(this.#recordedFolder(read));
  }

  #variable(name) { return variable(this.#env, name); }

  // Every git.exe on PATH, not only the first: a small Git without Bash may sit in front of a full one.
  // A PATH entry may be quoted; the quotes are not part of the folder.
  #gitsOnPath() {
    const folders = this.#variable('PATH').split(';').map((entry) => entry.trim().replace(/^"(.*)"$/, '$1')).filter((folder) => path.win32.isAbsolute(folder));
    return [...new Set(folders.map((folder) => path.win32.join(folder, 'git.exe')))].filter((file) => this.#isFile(file));
  }

  #inside(folder) { return folder ? BASH_PLACES.map((place) => path.win32.join(folder, ...place)) : []; }

  // Bash in the folders above a git program, for the path as given and for the file a link points to.
  #above(program) {
    if (!program) return [];
    return [...new Set([program, this.#realPath(program)])].flatMap((file) => {
      const folders = [];
      for (let folder = path.win32.dirname(file); folders.length < GIT_DEPTH; folder = folders.at(-1)) folders.push(path.win32.dirname(folder));
      return folders.flatMap((folder) => this.#inside(folder));
    });
  }

  // Never one of the files that only start WSL.
  #namedBash() {
    const file = path.win32.normalize(this.#named);
    return path.win32.isAbsolute(file) && /\\bash\.exe$/i.test(file) && !/\\(?:system32|sysnative|syswow64|windowsapps)\\bash\.exe$/i.test(file) ? [file] : [];
  }

  #usualFolders() {
    const programs = ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)'].map((name) => this.#variable(name));
    const local = this.#variable('LOCALAPPDATA');
    return [...programs, local && path.win32.join(local, 'Programs')].filter(Boolean).map((folder) => path.win32.join(folder, 'Git'));
  }

  // Git's own answer for its folder, for a git.exe that is only a starter for one elsewhere. A
  // GIT_EXEC_PATH variable would replace that answer, so it is left out.
  #programFolder(git) {
    const env = Object.fromEntries(Object.entries(this.#env).filter(([key]) => key.toUpperCase() !== 'GIT_EXEC_PATH'));
    const answer = this.#output(git, ['--exec-path'], { env }).trim();
    return /^(?:[A-Za-z]:|[\\/]{2})[\\/]/.test(answer) ? path.win32.join(path.win32.normalize(answer), 'git.exe') : '';
  }

  #recordedFolder([hive, ...view]) {
    const reg = path.win32.join(this.#variable('SystemRoot') || 'C:\\Windows', 'System32', 'reg.exe');
    const answer = this.#output(reg, ['query', `${hive}\\SOFTWARE\\GitForWindows`, '/v', 'InstallPath', ...view]);
    return /^\s*InstallPath\s+REG_(?:EXPAND_)?SZ\s+(\S.*?)\s*$/m.exec(answer)?.[1] || '';
  }

  #output(program, args, options = {}) {
    const result = this.#run(program, args, { encoding: 'utf8', timeout: LOOKUP_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], ...options });
    return !result.error && result.status === 0 ? String(result.stdout || '') : '';
  }
}

// What a session start says when Bash is missing.
const MISSING_LINE = "Toolkit: Bash (part of Git for Windows) is missing on this computer. Say `setup toolkit` and it offers to install it. Toolkit's safety checks stay on. Tell the owner before other work.";
const RESTART = 'Quit this app fully, open it again, then say `setup toolkit`.';
const BY_HAND = `To install it by hand, get Git for Windows from ${INSTALL_PAGE}, then say \`setup toolkit\`.`;

class GitBashSetup {
  #finder; #env; #run;
  constructor({ env = process.env, named = '', run = spawnSync, finder = new GitBash({ env, named, run }) } = {}) {
    this.#finder = finder;
    this.#env = env;
    this.#run = run;
  }

  // '' when setup can carry on, else what to tell the owner and the agent; setup then stops having
  // changed nothing of its own. `rerun` is the command that says yes to the install.
  blocker({ install = false, rerun } = {}) {
    const before = this.#finder.find();
    if (before.bash) return before.gitOnPath ? '' : this.#notOnPath();
    return install ? this.#install() : this.#ask(rerun);
  }

  #ask(rerun) {
    return [
      'SETUP STOPPED: Toolkit needs Bash, and it is not on this computer. Nothing was changed.',
      'Ask the owner: "Toolkit needs Bash, and it is not on this computer. It comes with Git for Windows, which is free, from git-scm.com. May I install it now? Windows may ask you to approve it, and a yes also accepts the installer\'s terms."',
      `On a yes, run this in the background or with a limit of at least 20 minutes: ${rerun}`,
      `On a no, setup stays unfinished. ${BY_HAND}`,
    ].join('\n');
  }

  #notOnPath() {
    return [
      `SETUP STOPPED: Bash is on this computer, but this app cannot see Git yet. ${RESTART}`,
      `If this message comes back after that, run the Git for Windows installer again (${INSTALL_PAGE}) and let it add Git to the command line.`,
    ].join('\n');
  }

  #install() {
    const local = variable(this.#env, 'LOCALAPPDATA');
    // By its full path: winget is a Windows app alias, which a PATH lookup here does not find.
    const winget = local ? path.win32.join(local, 'Microsoft', 'WindowsApps', 'winget.exe') : '';
    const result = winget ? this.#run(winget, [...INSTALL_ARGS], { timeout: INSTALL_TIMEOUT_MS, windowsHide: true, stdio: 'ignore' }) : { error: { code: 'ENOENT' } };
    // Bash being there decides, not winget's own answer.
    if (this.#finder.find().bash) return `SETUP STOPPED: Git for Windows is installed, and Bash with it. ${RESTART}`;
    if (result.error?.code === 'ETIMEDOUT') {
      return `SETUP STOPPED: the install did not finish in ${INSTALL_TIMEOUT_MS / 60000} minutes and may still be running. Wait for it to end, then say \`setup toolkit\`. Toolkit changed nothing else.`;
    }
    if (result.error) return `SETUP STOPPED: Windows' own installer, winget, could not start on this computer, so Toolkit could not install Bash. Nothing was changed. ${BY_HAND}`;
    return [
      `SETUP STOPPED: Git for Windows was not installed, so Bash is still missing. Nothing else was changed. ${BY_HAND}`,
      `For the agent: winget ended with code ${result.status}.`,
    ].join('\n');
  }
}

module.exports = { GitBash, GitBashSetup, INSTALL_FLAG, MISSING_LINE };
