'use strict';

// The Live lanes row of the governance table (INT-TK421-1515): this computer's controller settings file, read
// for the table and changed on the owner's own word (toolkit-controller-settings.cjs keeps the file).

const fs = require('node:fs');
const settings = require('./toolkit-controller-settings.cjs');

class LiveLanes {
  #registryOptions; #environment; #settingsMaker;

  // `settingsMaker(root)` makes the file where this computer has none, as a takeover makes it; null where it cannot.
  constructor({ registryOptions, environment, settingsMaker = null }) {
    this.#registryOptions = registryOptions;
    this.#environment = environment;
    this.#settingsMaker = settingsMaker;
  }

  #file(state) { return settings.localFile(state.repository_id, this.#registryOptions); }

  // What the file gives, Toolkit's default while there is none, 'unreadable' for a file that cannot be used
  // (never replaced or guessed past), or null with no repository identity.
  read(state) {
    try {
      if (!fs.existsSync(this.#file(state))) return settings.defaultSettings().live_lanes;
    } catch { return null; }
    return settings.liveLanes({ repositoryId: state.repository_id, repository: state.repository, registryOptions: this.#registryOptions }) ?? 'unreadable';
  }

  // The owner's change, made and read back: { ok, line }, `unsure` where it failed after a write may have gone through. A
  // missing file is made first, so the change the row offers is never refused until a takeover has run (INT-TK421-1738
  // point 7).
  set(state, { liveLanes, said }) {
    const words = String(liveLanes);
    let begun = false, unused = '';
    const failed = why => ({ ok: false, unsure: begun, line: begun ? `Live lanes: Toolkit cannot tell whether they changed, because ${why.replace(/\.$/, '')}. Say toolkit governance to see how they stand now.` : `Live lanes: not changed, because ${why.replace(/\.$/, '')}. Nothing was written.` });
    try {
      const file = this.#file(state);
      if (!fs.existsSync(file)) {
        const made = this.#settingsMaker ? this.#settingsMaker(state.root) : null;
        begun = fs.existsSync(file);
        if (!made || !fs.existsSync(file)) return failed(made?.text || 'this computer has no controller settings file yet, and it could not be made from here');
        if (made.unused) unused = ` Beside that, ${made.unused}.`;
      }
      const result = new settings.ControllerSettings({ file, environment: this.#environment }).set({ live_lanes: liveLanes }, { ownerSaid: said });
      begun = true;
      if (this.read(state) !== liveLanes) return failed('it did not read back');
      return { ok: true, changed: result.changed.length > 0, line: result.changed.length ? `Live lanes: ${words} from now on. The controller's next gate start follows it, and nothing running is stopped.${unused}` : `Live lanes is already ${words}. Nothing changed.${unused}` };
    } catch (error) {
      if (!error.code) throw error;
      return failed(error.code.startsWith('SETTINGS_') ? error.message : `the settings file could not be written (${error.code})`);
    }
  }
}

module.exports = Object.freeze({ LiveLanes, MAX_LANES: settings.MAX_LANES });
