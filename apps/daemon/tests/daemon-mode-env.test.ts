import { describe, expect, it } from 'vitest';
import { projectCommandEnv, withoutDaemonMode } from '../src/daemon-mode-env.js';

describe('daemon child environment', () => {
  it('drops control authority case-insensitively and keeps the data-root contract', () => {
    const env = { Path: 'path', PIXO_DATA_DIR: 'isolated', NODE_ENV: 'production',
      pixO_Api_token: 'fixture', PIXO_SIDECAR_LAUNCH: 'fixture', node_channel_fd: '3', NODE_CHANNEL_SERIALIZATION_MODE: 'json' };
    expect(withoutDaemonMode(env)).toEqual({ Path: 'path', PIXO_DATA_DIR: 'isolated' });
    expect(env.pixO_Api_token).toBe('fixture');
  });
  it('keeps agent tokens out of game and terminal processes', () => {
    const env = { Path: 'path', PIXO_DATA_DIR: 'isolated', PIXO_TOOL_TOKEN: 'fixture', PIXO_OPENPIXO_AGENT_TOKEN: 'fixture', openai_api_key: 'fixture' };
    expect(projectCommandEnv(env)).toEqual({ Path: 'path', PIXO_DATA_DIR: 'isolated' });
    expect(withoutDaemonMode(env).PIXO_TOOL_TOKEN).toBe('fixture');
  });
});
