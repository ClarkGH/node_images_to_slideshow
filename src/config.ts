/* Settings read from the environment. Pure: takes the env, returns
 * values or throws, so a bad setting stops startup with a clear message
 * instead of a server listening somewhere unexpected. */

/* 4000, not 3000: Shotlify's dev server has 3000. */
export const DEFAULT_PORT = 4000;

export const readPort = (env: NodeJS.ProcessEnv): number => {
  const raw = env.PORT?.trim();
  if (!raw) return DEFAULT_PORT;

  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) {
    throw new Error(`PORT must be a whole number 1-65535, got "${raw}"`);
  }
  return port;
};
