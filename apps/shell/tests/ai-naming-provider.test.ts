import { describe, expect, it } from 'vitest'
import { resolveNamingProvider } from '../src/main/ai-naming-provider'

/**
 * The naming service resolves its provider the same way the rest of the app
 * does: shared `resolveAiSettings` + `activeProvider` from
 * `@jianjingoffice/ai-provider`, with custom endpoint credentials resolved from
 * the environment. With glm as the BYOK default, an unconfigured settings file
 * declines the request instead of silently borrowing a login key.
 */

describe('resolveNamingProvider', () => {
  it('declines when no provider is configured, even with a login key', () => {
    expect(resolveNamingProvider({}, 'gsk-live-key')).toBeNull()
    expect(resolveNamingProvider({}, '')).toBeNull()
  })

  it('declines when the settings file could not be read at all', () => {
    expect(resolveNamingProvider(null, '')).toBeNull()
  })

  it('honors a configured provider', () => {
    const resolved = resolveNamingProvider(
      {
        provider: 'anthropic',
        providers: { anthropic: { apiKey: 'sk-ant', model: 'claude-sonnet-4-6' } },
      },
      '',
    )
    expect(resolved?.provider).toBe('anthropic')
    expect(resolved?.config.apiKey).toBe('sk-ant')
    expect(resolved?.config.model).toBe('claude-sonnet-4-6')
  })

  it('falls back to glm when the configured provider is half-filled', () => {
    const resolved = resolveNamingProvider(
      {
        provider: 'anthropic',
        providers: {
          anthropic: { apiKey: 'sk-ant', model: '' },
          glm: { apiKey: 'glm-key', model: 'glm-4.7-flash' },
        },
      },
      'gsk-live-key',
    )
    expect(resolved?.provider).toBe('glm')
    expect(resolved?.config.apiKey).toBe('glm-key')
  })

  it('falls back to glm for a provider this build does not have', () => {
    const resolved = resolveNamingProvider(
      {
        provider: 'not-a-provider',
        providers: { glm: { apiKey: 'glm-key', model: 'glm-4.7-flash' } },
      },
      'gsk-live-key',
    )
    expect(resolved?.provider).toBe('glm')
  })

  it('does not need a key for codex', () => {
    const resolved = resolveNamingProvider({ provider: 'codex', providers: {} }, '')
    expect(resolved?.provider).toBe('codex')
  })

  it("resolves a custom endpoint's key from the environment", () => {
    process.env.JIANJINGOFFICE_NAMING_TEST_KEY = 'from-env'
    try {
      const resolved = resolveNamingProvider(
        {
          provider: 'custom',
          providers: {
            custom: {
              apiKey: '',
              model: 'local-model',
              baseUrl: 'http://127.0.0.1:11434/v1',
              profile: { apiKeyEnv: 'JIANJINGOFFICE_NAMING_TEST_KEY' },
            },
          },
        },
        '',
      )
      expect(resolved?.provider).toBe('custom')
      expect(resolved?.config.apiKey).toBe('from-env')
    } finally {
      delete process.env.JIANJINGOFFICE_NAMING_TEST_KEY
    }
  })
})
