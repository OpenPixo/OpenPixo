/**
 * The daemon's environment without the mode it runs in. The packaged daemon is
 * started with NODE_ENV=production, which says something about the daemon only: a
 * package manager reads it as "leave out the development dependencies" (npm does, and
 * a web game's `vite` is one), and a dev server as "behave like a release". Games and
 * agents get the environment a terminal would give them.
 */
export function withoutDaemonMode<T extends NodeJS.ProcessEnv | Record<string, string>>(env: T): T {
  const copy = stripControlCredentials(env);
  for (const key of Object.keys(copy)) if (key.toUpperCase() === 'NODE_ENV') delete copy[key];
  return copy;
}

/**
 * The parent control plane owns these credentials and IPC handles. Environment
 * keys on Windows are case-insensitive. Preserve PIXO_DATA_DIR for every child.
 */
export function stripControlCredentials<T extends NodeJS.ProcessEnv>(env: T): T {
  const copy = { ...env };
  for (const key of Object.keys(copy)) {
    if (/^(?:PIXO_API_TOKEN|PIXO_SIDECAR_.*|NODE_CHANNEL_FD|NODE_CHANNEL_SERIALIZATION_MODE)$/iu.test(key)) delete copy[key];
  }
  return copy;
}

/** Terminals, installs and project commands do not act on behalf of an agent run. */
export function projectCommandEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy = withoutDaemonMode(env);
  for (const key of Object.keys(copy)) {
    if (/^(?:PIXO_TOOL_TOKEN|PIXO_OPENPIXO_AGENT_TOKEN|PIXO_FAL_KEY|FAL_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY)$/iu.test(key)) delete copy[key];
  }
  return copy;
}
