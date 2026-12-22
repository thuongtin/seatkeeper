/** Reading usage may take a minute, longer than Orca waits by default. */
const PATIENCE = { timeoutMs: 90_000 }

/** The only connection to the plugin's worker. Tokens go in and never come back. */
export const request = (name, input = {}) => orca.plugin.request(name, input, PATIENCE)

export const onChange = (handler) => orca.plugin.on('changed', handler)
