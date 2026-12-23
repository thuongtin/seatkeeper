import os from 'node:os'
import path from 'node:path'

/**
 * Every location the plugin reads or writes, resolved once. SEATKEEPER_SANDBOX moves all of them
 * under one folder, which is how tests and `orca plugin check` stay away from real accounts.
 * @param {NodeJS.ProcessEnv} env
 */
export function resolvePaths(env = process.env, platform = process.platform) {
  const sandbox = env.SEATKEEPER_SANDBOX ? path.resolve(env.SEATKEEPER_SANDBOX) : null
  const home = sandbox ?? os.homedir()
  const config = sandbox || !env.XDG_CONFIG_HOME ? path.join(home, '.config') : env.XDG_CONFIG_HOME
  const orcaDefault =
    platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'orca')
      : platform === 'win32'
        ? path.join(sandbox || !env.APPDATA ? path.join(home, 'AppData', 'Roaming') : env.APPDATA, 'orca')
        : path.join(config, 'orca')
  const orcaData = sandbox ? orcaDefault : env.ORCA_USER_DATA_PATH || orcaDefault
  const root = path.join(config, 'seatkeeper')
  return {
    sandbox,
    home,
    root,
    state: path.join(root, 'state.json'),
    history: path.join(root, 'history'),
    pins: path.join(root, 'pins'),
    merged: path.join(root, 'merged'),
    routes: path.join(root, 'routes.json'),
    bin: path.join(root, 'bin'),
    shim: path.join(root, 'bin', 'claude'),
    runtimes: path.join(root, 'bin', 'runtimes'),
    launches: path.join(root, 'launches'),
    owners: path.join(root, 'owners.json'),
    meter: path.join(root, 'meter'),
    queue: path.join(root, 'restarts.json'),
    lock: path.join(root, 'lock'),
    importFile: path.join(root, 'import.json'),
    importResult: path.join(root, 'import-result.json'),
    claudeDir: path.join(home, '.claude'),
    orcaProfiles: path.join(orcaData, 'claude-profiles'),
    orcaPlugins: path.join(orcaData, 'plugins'),
    bots: path.join(home, '.orca', 'bots')
  }
}
/** @typedef {ReturnType<typeof resolvePaths>} Paths */
