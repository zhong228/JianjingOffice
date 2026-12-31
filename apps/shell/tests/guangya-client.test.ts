import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CloudSyncError } from '../src/main/webdav-client'
import {
  GuangyaCloudClient,
  type GuangyaTokens,
  type GuangyaWebFingerprint,
} from '../src/main/guangya-client'

const TOKENS: GuangyaTokens & GuangyaWebFingerprint = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  deviceId: 'bdb813dc42334b5ba3c13767493aa67d',
  deviceSign: 'wdi10.bdb813dc42334b5ba3c13767493aa67dxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  webDeviceId: '0881715873a0666bb05c38b121803b1e',
  smid: 'shumei-box-id',
  phone: '+86 86100003226',
}

function jsonResponse(status: number, body: unknown): Response {
  return { status, json: async () => body } as Response
}

function htmlResponse(status: number, body: string): Response {
  return {
    status,
    json: async () => {
      throw new Error('not json')
    },
    text: async () => body,
  } as unknown as Response
}

function folderListResponse(parentId: string, extra: Record<string, unknown> = {}): Response {
  return jsonResponse(200, {
    code: 0,
    msg: 'success',
    ...extra,
    data: {
      list: parentId === '' ? [{ fileId: 'folder-1', fileName: '简境Office', resType: 2 }] : [],
    },
  })
}

function bodyOf(init?: RequestInit): Record<string, unknown> {
  return (JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>) ?? {}
}

describe('GuangyaCloudClient web-protocol auth', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends the same did/dt/smid headers and /userres/v1 endpoints as the web client', async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(folderListResponse(String(bodyOf(init).parentId ?? ''))),
    )
    const client = new GuangyaCloudClient(TOKENS)
    const items = await client.list(['简境Office'])

    expect(items).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const [url, init] of fetchMock.mock.calls) {
      expect(String(url)).toContain('/userres/v1/file/get_file_list')
      expect(String(url)).not.toContain('nd.bizuserres.s')
      const headers = init.headers as Record<string, string>
      expect(headers.Authorization).toBe('Bearer access-1')
      expect(headers.did).toBe(TOKENS.webDeviceId)
      expect(headers.dt).toBe('4')
      expect(headers.smid).toBe(TOKENS.smid)
    }
  })

  it('does not mislabel a business response containing "token" as an expired login', async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(
        folderListResponse(String(bodyOf(init).parentId ?? ''), {
          code: 156,
          msg: 'upload token already exists',
        }),
      ),
    )
    const client = new GuangyaCloudClient(TOKENS)
    await expect(client.list(['简境Office'])).resolves.toEqual([])

    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/v1/auth/token'))).toBe(false)
  })

  it('refreshes the token on HTTP 401 code 117 and retries once', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (String(url).includes('/v1/auth/token')) {
        return Promise.resolve(
          jsonResponse(200, { access_token: 'access-2', refresh_token: 'refresh-2' }),
        )
      }
      const headers = init?.headers as Record<string, string>
      if (headers.Authorization === 'Bearer access-2') {
        return Promise.resolve(folderListResponse(String(bodyOf(init).parentId ?? '')))
      }
      return Promise.resolve(jsonResponse(401, { code: 117, msg: '无效token' }))
    })
    const refreshed = vi.fn()
    const client = new GuangyaCloudClient(TOKENS, refreshed)

    await expect(client.list(['简境Office'])).resolves.toEqual([])
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/v1/auth/token'))).toBe(true)
    expect(refreshed).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'access-2' }))
  })

  it('keeps the real auth error when the refresh endpoint is unavailable', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (String(url).includes('/v1/auth/token')) {
        return Promise.resolve(htmlResponse(502, '<html>502 Bad Gateway</html>'))
      }
      return Promise.resolve(jsonResponse(401, { code: 117, msg: '无效token' }))
    })
    const client = new GuangyaCloudClient(TOKENS)

    const error = await client.list(['简境Office']).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(CloudSyncError)
    expect((error as CloudSyncError).message).toContain('无效token')
    expect((error as CloudSyncError).message).not.toContain('登录已过期')
  })

  it('treats an explicit unauthenticated response from /v1/user/me as expired', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(401, {
        error: 'unauthenticated',
        error_code: 16,
        error_description: 'Authorize failed',
      }),
    )
    const client = new GuangyaCloudClient(TOKENS)
    await expect(client.probe()).rejects.toThrow('登录已过期')
  })

  it('ignores shape quirks in /v1/user/me so a fresh login is not discarded', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {}))
    const client = new GuangyaCloudClient(TOKENS)
    await expect(client.probe()).resolves.toEqual({})
  })

  it('reads the web client’s signedURL field when downloading a file', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const body = bodyOf(init)
      if (String(url).includes('get_file_list')) {
        return Promise.resolve(
          jsonResponse(200, {
            code: 0,
            msg: 'success',
            data: {
              list:
                body.parentId === ''
                  ? [{ fileId: 'folder-1', fileName: '简境Office', resType: 2 }]
                  : [{ fileId: 'file-1', fileName: 'a.docx', resType: 1 }],
            },
          }),
        )
      }
      if (String(url).includes('get_res_download_url')) {
        return Promise.resolve(
          jsonResponse(200, {
            code: 0,
            msg: 'success',
            data: { signedURL: 'https://oss.example.com/signed-file', requestId: 'req-1' },
          }),
        )
      }
      if (String(url).includes('oss.example.com')) {
        return Promise.resolve({
          status: 200,
          arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        } as Response)
      }
      throw new Error(`unexpected url: ${url}`)
    })
    const client = new GuangyaCloudClient(TOKENS)
    const local = `/tmp/gy-download-${Date.now()}.docx`
    await client.getFile(['简境Office', 'a.docx'], local)
    const { readFileSync, unlinkSync } = await import('node:fs')
    expect([...readFileSync(local)]).toEqual([1, 2, 3])
    unlinkSync(local)
  })
})
