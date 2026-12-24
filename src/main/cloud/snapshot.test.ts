import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CloudEntry } from '../cloud115/parsing'
import type { ScanOptions } from '../../shared/types'

const env = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => env.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  }
}))
vi.mock('../thumbnail', () => ({ removeSeriesArtifacts: vi.fn() }))
vi.mock('../pageThumb', () => ({ removePageThumbs: vi.fn() }))

import {
  addLibrary,
  closeDb,
  getChapterPageFile,
  getChapterSource,
  getLibrary,
  getProgress,
  listSeries,
  openDb,
  removeLibrary,
  saveProgress,
  setLibrarySource,
  sourceChaptersBySeries
} from '../db'
import { scanCloudLibrary } from './scanner'
import { davAccounts, davConnection, forgetDavAccount, saveDavAccount } from '../webdav/accounts'
import { getSetting, setSetting } from '../settings'

const dir = (id: string, mtime?: number): CloudEntry => ({
  id,
  name: id,
  isDir: true,
  size: 0,
  mtime
})
const file = (id: string): CloudEntry => ({ id, name: id, isDir: false, size: 20 })
let tree: Record<string, CloudEntry[]>
let libraryId: number
const listAll = vi.fn(async (id: string) => {
  if (!tree[id]) throw new Error('读取中断')
  return tree[id]
})
const scan = (options: ScanOptions = {}, id = libraryId) =>
  scanCloudLibrary({
    libraryId: id,
    scheme: 'cloud189',
    cacheDir: () => env.dir,
    cloudFolderId: 'root',
    listAll,
    options: { layout: 'multi', ...options }
  })

beforeEach(() => {
  env.dir = mkdtempSync(join(tmpdir(), 'yudu-scan-'))
  openDb()
  libraryId = addLibrary('漫画', 'cloud189://one', 'cloud189').id
  setLibrarySource(libraryId, 'one')
  tree = {
    root: [dir('A', 1), dir('B', 2)],
    A: [dir('第一话', 3), file('第二话.zip')],
    第一话: [file('001.jpg')],
    B: [file('第三话.cbz')]
  }
  listAll.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
  closeDb()
  rmSync(env.dir, { recursive: true, force: true })
})

it('重启后复用未变的系列，父目录变化只列新增话，完整扫描忽略两级缓存', async () => {
  await scan()
  closeDb()
  openDb()
  listAll.mockClear()
  expect(await scan()).toMatchObject({ series: 2, chapters: 3, reused: 2 })
  expect(listAll.mock.calls).toEqual([['root']])
  tree.root[0].mtime = 4
  tree.A.push(dir('第四话', 5))
  tree.第四话 = [file('005.jpg')]
  listAll.mockClear()
  expect((await scan()).chapters).toBe(4)
  expect(listAll.mock.calls.flat()).toEqual(['root', 'A', '第四话'])
  listAll.mockClear()
  tree.第一话.push(file('002.jpg'))
  expect((await scan({ mode: 'full' })).reused).toBe(0)
  expect(listAll.mock.calls.flat()).toEqual(['root', 'A', '第一话', '第四话', 'B'])
  const chapters = listSeries().flatMap((s) => sourceChaptersBySeries(s.id))
  expect(chapters.some((ch) => ch.page_count === 2)).toBe(true)
})

it('无时间戳的目录只复用十分钟，命中不延长有效期', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
  tree.root[0].mtime = undefined
  await scan()
  now.mockReturnValue(600_999)
  expect((await scan()).reused).toBe(2)
  now.mockReturnValue(601_000)
  expect((await scan()).reused).toBe(1)
  tree.root[1].name = '新书名'
  expect((await scan()).reused).toBe(1)
})

it('读取中断不覆盖已保存的页清单与进度，切换布局复用章节标识', async () => {
  await scan()
  const chapter = listSeries()
    .flatMap((s) => sourceChaptersBySeries(s.id))
    .find((ch) => ch.kind === 'cfolder')!
  saveProgress(chapter.id, 0, true)
  tree.A = [file('改名.zip')]
  delete tree.B
  await expect(scan({ mode: 'full' })).rejects.toThrow('读取中断')
  expect(getChapterPageFile(chapter.id, 0)?.file_id).toBe('001.jpg')
  expect(await scan({ layout: 'single' })).toMatchObject({ series: 1, chapters: 3, reused: 2 })
  expect(getProgress([chapter.id])[0].completed).toBe(1)
  expect((await scan()).series).toBe(2)
  expect(getProgress([chapter.id])[0].completed).toBe(1)
})

it('同一网盘的两个账号使用相同远端编号时章节与快照独立，移除一个不影响另一个', async () => {
  await scan()
  const other = addLibrary('第二个账号', 'cloud189://two', 'cloud189').id
  setLibrarySource(other, 'two')
  expect((await scan({}, other)).reused).toBe(0)
  expect(listSeries()).toHaveLength(4)
  const chapters = listSeries().flatMap((s) => sourceChaptersBySeries(s.id))
  expect(new Set(chapters.map((ch) => ch.path)).size).toBe(6)
  expect(new Set(chapters.map((ch) => getChapterSource(ch.id)?.sourceId))).toEqual(
    new Set(['one', 'two'])
  )
  removeLibrary(libraryId)
  expect(listSeries()).toHaveLength(2)
  expect(openDb().prepare('SELECT library_id FROM scan_snapshots').all()).toEqual([
    { library_id: other }
  ])
})

it('旧 WebDAV 连接升级不扩大范围，改密同步挂载，移除目录仍能浏览账号', () => {
  const url = 'https://nas.example.com/dav/books/'
  const lib = addLibrary('旧书库', 'webdav://old', 'webdav')
  setSetting(`webdav:${lib.id}`, { url, username: 'user', password: 'plain:v1:old' })
  const [account] = davAccounts()
  expect(account).toEqual({ id: getLibrary(lib.id)?.source_id, url, username: 'user' })
  expect(davConnection(account.id).password).toBe('old')
  expect(saveDavAccount({ url, username: 'user', password: 'updated' })).toBe(account.id)
  expect(getSetting<{ password: string }>(`webdav:${lib.id}`, { password: '' }).password).toMatch(
    /^enc:v1:/
  )
  removeLibrary(lib.id)
  expect(davConnection(account.id).password).toBe('updated')
  forgetDavAccount(account.id)
  expect(() => davConnection(account.id)).toThrow()
})

it('取消正在读取的云端目录不会提交新快照，也不会移除旧系列', async () => {
  await scan()
  tree.root = [dir('B', 6)]
  const controller = new AbortController()
  listAll.mockImplementationOnce(async () => {
    controller.abort(new Error('扫描已取消'))
    return tree.root
  })
  await expect(
    scanCloudLibrary({
      libraryId,
      cloudFolderId: 'root',
      scheme: 'cloud189',
      cacheDir: () => env.dir,
      listAll,
      options: { signal: controller.signal }
    })
  ).rejects.toThrow('扫描已取消')
  expect(listSeries()).toHaveLength(2)
  tree.root = [dir('A', 1), dir('B', 2)]
  expect((await scan()).reused).toBe(2)
})

it('根目录新增与移除作品时保留未变系列的标识、进度和已知压缩包页数', async () => {
  await scan()
  const series = listSeries().find((s) => s.title === 'B')!
  const [chapter] = sourceChaptersBySeries(series.id)
  openDb().prepare('UPDATE chapters SET page_count = ? WHERE id = ?').run(50, chapter.id)
  saveProgress(chapter.id, 12, false)
  tree.root = [dir('B', 2), file('D.zip')]
  await scan()
  expect(
    listSeries()
      .map((s) => s.title)
      .sort()
  ).toEqual(['B', 'D'])
  expect(sourceChaptersBySeries(series.id)[0].page_count).toBe(50)
  expect(getProgress([chapter.id])[0].page).toBe(12)
})
