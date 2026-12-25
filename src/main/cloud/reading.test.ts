import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ dir: '', secure: true }))
vi.mock('electron', () => ({
  app: { getPath: () => env.dir },
  safeStorage: {
    isEncryptionAvailable: () => env.secure,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  }
}))
vi.mock('../events', () => ({ broadcast: vi.fn() }))
vi.mock('../pageThumb', () => ({ removePageThumbs: vi.fn(async () => {}) }))
vi.mock('../thumbnail', () => ({ removeSeriesArtifacts: vi.fn() }))
vi.mock('../cloud189/client', () => ({
  cloudCacheDir: () => join(env.dir, 'cache', 'cloud189'),
  noteCloudError: () => null
}))
import {
  openDb,
  closeDb,
  addLibrary,
  getChapter,
  getChapterPageFile,
  listLibraries,
  listSeries,
  neighborChapters,
  setLibrarySource,
  sourceChaptersBySeries,
  getChapterSource
} from '../db'
import { getSetting, setSetting } from '../settings'
import { encryptSecret } from '../util/secret'
import { session115 } from '../cloud115/client'
import { Pan123, panSession, panCacheDir, queryFields } from '../cloud123/client'
import { ensure115ChapterPage } from '../cloud115/reader'
import { checkConnection } from './connection'
import { setReading, waitForReader } from './activity'
import { preparePreview, discardPreviews, isPreview } from './preview'
import { scanCloudLibrary } from './scanner'
import { cacheStats, clearTemporaryCache, resetIndex } from '../cloud189/cache'
import { setOfflinePinned } from '../cloud189/offline'

beforeEach(async () => {
  env.dir = mkdtempSync(join(tmpdir(), 'yudu-preview-'))
  env.secure = true
  openDb()
  await resetIndex()
})
afterEach(() => {
  setReading(1, false)
  setReading(2, false)
  vi.unstubAllGlobals()
  discardPreviews()
  closeDb()
  rmSync(env.dir, { recursive: true, force: true })
})

it('123 请求校验值与苹果端固定样例一致', () => {
  expect(queryFields('/b/api/file/list/new', 1762700000000, 4825167)).toEqual({
    '3184024651': '1762700000-4825167-87976377'
  })
})

it('123 自动续登、分页、解析下载跳转并按来源取图，离线时命中缓存', async () => {
  const id = randomUUID()
  const pan = panSession(id)
  const target = 'https://files.example/image'
  const shell =
    'https://shell.example/download?params=' +
    encodeURIComponent(Buffer.from('https://origin.example/x').toString('base64'))
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ code: 200, data: { token: 'old' } }))
    .mockResolvedValueOnce(Response.json({ code: 401 }))
    .mockResolvedValueOnce(Response.json({ code: 200, data: { token: 'new' } }))
    .mockResolvedValueOnce(
      Response.json({
        code: 0,
        data: { Total: 2, InfoList: [{ Type: 1, FileId: 5, FileName: '漫画' }] }
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        code: 0,
        data: {
          Total: 2,
          Next: '-1',
          InfoList: [
            { Type: 0, FileId: 8, FileName: '8.png', Size: 4, Etag: 'filehash', S3KeyFlag: 'key' }
          ]
        }
      })
    )
    .mockResolvedValueOnce(Response.json({ code: 0, data: { DownloadUrl: shell } }))
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: target } }))
    .mockResolvedValueOnce(new Response('data'))
  vi.stubGlobal('fetch', mock)
  await pan.login('abc@example.com', 'secret')
  expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual({
    mail: 'abc@example.com',
    password: 'secret',
    type: 2
  })
  expect(new Pan123(id).status().loggedIn).toBe(true)
  const entries = await pan.list('3')
  expect(entries.map((e) => e.id)).toEqual(['5', '3-8'])
  expect(mock.mock.calls[3][1].headers.Authorization).toBe('Bearer new')
  expect(new URL(mock.mock.calls[4][0]).searchParams.get('Page')).toBe('2')
  const chapter = preparePreview({ kind: '123', sourceId: id, name: '试读', folder: '3' }, entries)
  const result = await ensure115ChapterPage(chapter, 0)
  expect(readFileSync(result.path, 'utf8')).toBe('data')
  expect(JSON.parse(mock.mock.calls[5][1].body)).toMatchObject({
    fileId: 8,
    etag: 'filehash',
    s3keyFlag: 'key'
  })
  expect(mock.mock.calls[6][0].href).toBe('https://origin.example/x')
  expect(mock.mock.calls[7][0]).toBe(target)
  expect(mock.mock.calls[7][1].headers).toEqual({
    'User-Agent': expect.stringContaining('openlist-client'),
    Referer: 'https://shell.example/'
  })
  pan.logout()
  await ensure115ChapterPage(chapter, 0)
  expect(mock).toHaveBeenCalledTimes(8)
}, 15000)

it('123 无系统加密时不保存凭据，网络故障不应注销，认证失效需要重新登录', async () => {
  env.secure = false
  const pan = new Pan123(randomUUID())
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ code: 200, data: { token: 'new' } }))
    .mockRejectedValueOnce(new Error('断网'))
    .mockResolvedValueOnce(Response.json({ code: 1001 }))
  vi.stubGlobal('fetch', mock)
  await pan.login('1234', 'secret')
  expect(getSetting('cloud123-cred:' + pan.id, null)).toBeNull()
  expect(await checkConnection(() => pan.capacity())).toBe('offline')
  expect(pan.status().loggedIn).toBe(true)
  expect(await checkConnection(() => pan.capacity())).toBe('expired')
  expect(pan.status().loggedIn).toBe(false)
})
it('有挂载时断开 123 仍绑定原账号，移除账号后解除绑定', async () => {
  const id = randomUUID()
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ code: 200, data: { token: 'one' } }))
    .mockResolvedValueOnce(Response.json({ code: 200, data: { token: 'two' } }))
  vi.stubGlobal('fetch', mock)
  const session = new Pan123(id)
  await session.login('first', 'pwd')
  session.logout(true)
  const restored = new Pan123(id)
  await expect(restored.login('second', 'pwd')).rejects.toThrow('原账号')
  restored.logout()
  expect((await restored.login('second', 'pwd')).username).toBe('second')
})

it('默认 115 和新增账号分别恢复凭据，过期与注销只影响当前账号', () => {
  const id = randomUUID()
  for (const [key, name] of [
    ['cloud115-cred', '旧账号'],
    ['cloud115-cred:' + id, '新账号']
  ])
    setSetting(key, {
      name,
      enc: encryptSecret(JSON.stringify({ uid: name, cid: 'cid', seid: 'seid' }))
    })
  const original = session115(),
    extra = session115(id)
  expect(original.cloud115Status()).toEqual({ loggedIn: true, username: '旧账号' })
  expect(extra.cloud115Status()).toEqual({ loggedIn: true, username: '新账号' })
  extra.noteApiError(new Error('990001'))
  expect(extra.cloud115Status().loggedIn).toBe(false)
  extra.cloud115Logout()
  expect(original.cloud115Status().loggedIn).toBe(true)
  expect(getSetting('cloud115-cred', null)).not.toBeNull()
  expect(getSetting('cloud115-cred:' + id, null)).toBeNull()
})

const file = (name: string) => ({ id: name, name, size: 4, isDir: false })
it('试读按自然顺序串联散图、压缩包、PDF，拒绝非目录内文件并在离开后回收', () => {
  const request = { kind: '115' as const, folder: '0', name: '漫画', sourceId: '' }
  const entries = ['10.pdf', '2.cbz', '10.jpg', '3.jpg', 'note.txt'].map(file)
  expect(() => preparePreview({ ...request, file: 'missing.zip' }, entries)).toThrow('不可试读')
  const id = preparePreview(request, entries)
  expect(isPreview(id)).toBe(true)
  expect(getChapterPageFile(id, 0)?.name).toBe('3.jpg')
  const next = neighborChapters(id)!.next!
  expect(next.title).toBe('2')
  expect(neighborChapters(next.id)?.next?.kind).toBe('pdf')
  expect(listLibraries()).toHaveLength(0)
  expect(listSeries()).toHaveLength(0)
  discardPreviews()
  expect(getChapter(id)).toBeUndefined()
  expect(isPreview(next.id)).toBe(false)
})

it('同编号目录跨账号隔离，清临时缓存保留受保护的离线文件', async () => {
  const path = panCacheDir()
  mkdirSync(path, { recursive: true })
  for (const id of [randomUUID(), randomUUID()]) {
    const lib = addLibrary(id, 'cloud123://' + id + '/0', '123')
    setLibrarySource(lib.id, id)
    await scanCloudLibrary({
      libraryId: lib.id,
      scheme: 'cloud123',
      cacheDir: () => path,
      cloudFolderId: '0',
      listAll: async () => [file('1.zip')]
    })
  }
  const series = listSeries()
  expect(series).toHaveLength(2)
  const chapters = series.map((s) => sourceChaptersBySeries(s.id)[0])
  expect(getChapterSource(chapters[0].id)?.sourceId).not.toBe(
    getChapterSource(chapters[1].id)?.sourceId
  )
  for (const ch of chapters) writeFileSync(ch.path, 'test')
  setOfflinePinned(series[0].id, true)
  expect(await cacheStats()).toMatchObject({ totalBytes: 8, temporaryBytes: 4, protectedBytes: 4 })
  expect(await clearTemporaryCache()).toBe(4)
  expect(existsSync(chapters[0].path)).toBe(true)
  expect(existsSync(chapters[1].path)).toBe(false)
  expect(getSetting('offlinePinnedSeries', [])).toEqual([series[0].id])
})

it('仅清临时缓存会保护散图页目录，不误保留相似文件名', async () => {
  const path = panCacheDir()
  const lib = addLibrary('漫画', 'cloud123://demo/0', '123')
  await scanCloudLibrary({
    libraryId: lib.id,
    scheme: 'cloud123',
    cacheDir: () => path,
    cloudFolderId: '0',
    listAll: async () => [file('01.png')],
    options: { layout: 'single' }
  })
  const series = listSeries()[0]
  const chapter = sourceChaptersBySeries(series.id)[0]
  const folder = join(path, 'f-' + chapter.id)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '00000-01.png'), 'data')
  writeFileSync(folder + '0', 'temp')
  setOfflinePinned(series.id, true)
  expect(await clearTemporaryCache()).toBe(4)
  expect(existsSync(join(folder, '00000-01.png'))).toBe(true)
  expect(existsSync(folder + '0')).toBe(false)
})

it('打开阅读器暂停扫描，所有窗口退出后恢复，等待可以取消', async () => {
  const lib = addLibrary('测试', 'cloud115://0', '115')
  const listAll = vi.fn(async () => [file('1.zip')])
  setReading(1, true)
  setReading(2, true)
  const scan = scanCloudLibrary({
    libraryId: lib.id,
    scheme: 'cloud115',
    cacheDir: () => env.dir,
    cloudFolderId: '0',
    listAll
  })
  const controller = new AbortController()
  const paused = waitForReader(controller.signal)
  controller.abort()
  await expect(paused).rejects.toThrow()
  setReading(1, false)
  await Promise.resolve()
  expect(listAll).not.toHaveBeenCalled()
  setReading(2, false)
  await scan
  expect(listAll).toHaveBeenCalledOnce()
})
it('检测连接区分登录过期、限流、离线和超时', async () => {
  expect(await checkConnection(async () => true)).toBe('online')
  for (const [message, state] of [
    ['990007', 'limited'],
    ['登录超时', 'expired'],
    ['WebDAV 认证失败', 'expired'],
    ['InvalidAccessToken', 'expired'],
    ['fetch failed', 'offline']
  ])
    expect(
      await checkConnection(async () => {
        throw new Error(message)
      })
    ).toBe(state)
  expect(await checkConnection(() => new Promise(() => {}), 5)).toBe('timeout')
})
