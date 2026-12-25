import { app, safeStorage } from 'electron'
import { broadcast } from '../events'
import { createHash, randomInt } from 'crypto'
import { crc32 } from 'zlib'
import { join } from 'path'
import { getSetting, setSetting } from '../settings'
import { encryptSecret, decryptSecret } from '../util/secret'
import { MinIntervalChain } from '../util/apiGate'
import type { CloudEntry } from '../cloud115/parsing'

const origin = 'https://yun.123pan.com'
const headers = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) openlist-client',
  platform: 'web',
  'app-version': '3',
  Origin: origin,
  Referer: origin + '/',
  'Content-Type': 'application/json;charset=UTF-8'
}
const api = new MinIntervalChain(300)
const lists = new MinIntervalChain(700)
export const panCacheDir = (): string => join(app.getPath('userData'), 'cache', 'cloud123')

// 与苹果端 Pan123Client 的请求格式、北京时间和校验字段保持一致。
export function queryFields(path: string, now = Date.now(), random = randomInt(10000001)) {
  const stamp = Math.floor(now / 1000)
  const digits = new Date(now + 8 * 3600000).toISOString().replace(/\D/g, '').slice(0, 12)
  const key = String(crc32(digits.replace(/\d/g, (d) => 'adefghlmyi'[Number(d)])))
  return { [key]: `${stamp}-${random}-${crc32([stamp, random, path, 'web', 3, key].join('|'))}` }
}

interface Item {
  FileName: string
  FileId: number
  Type: number
  Size?: number
  Etag?: string
  S3KeyFlag?: string
  UpdateAt?: string
}
interface Reply {
  code: number
  message?: string
  data?: {
    token?: string
    InfoList?: Item[]
    Total?: number
    Next?: string | number
    DownloadUrl?: string
    SpaceUsed?: number
    SpaceSize?: number
  }
}
type Account = { username: string; token: string; password: string }

async function request(url: string, body?: object, token?: string): Promise<Reply> {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: token ? { ...headers, Authorization: 'Bearer ' + token } : headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  })
  if (res.status === 401) return { code: 401 }
  if (!res.ok) throw new Error(`123 云盘连接失败（HTTP ${res.status}）`)
  return (await res.json()) as Reply
}

function downloadAddress(value: string, base?: URL): URL {
  const url = new URL(value, base)
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('123 云盘下载地址无效')
  return url
}

export class Pan123 {
  private account?: Account
  private expired = false
  private revision = 0
  private refreshing?: Promise<void>
  private folders = new Map<string, Map<number, Item>>()
  private get key() {
    return 'cloud123-cred:' + this.id
  }
  constructor(readonly id: string) {
    const saved = getSetting<string | null>(this.key, null)
    if (saved) {
      try {
        this.account = JSON.parse(decryptSecret(saved))
      } catch {
        /* 凭据损坏时重新登录 */
      }
    }
  }
  status() {
    return {
      id: this.id,
      loggedIn: !this.expired && !!this.account?.token,
      username: this.account?.username ?? ''
    }
  }
  private owner(username: string): string {
    return createHash('sha256')
      .update(this.id + ':' + username.toLowerCase())
      .digest('hex')
  }
  logout(keepOwner = false) {
    if (!keepOwner) setSetting(this.key + '-owner', null)
    else if (this.account) setSetting(this.key + '-owner', this.owner(this.account.username))
    this.revision++
    this.account = undefined
    this.folders.clear()
    setSetting(this.key, null)
    return this.status()
  }
  async login(username: string, password: string) {
    if (!username.trim() || !password) throw new Error('请填写账号和密码')
    const bound = getSetting<string | null>(this.key + '-owner', null)
    if (
      (bound && bound !== this.owner(username)) ||
      (this.account && this.account.username.toLowerCase() !== username.toLowerCase())
    )
      throw new Error('请使用原账号登录，或添加新账号')
    const rev = ++this.revision
    const reply = await request(
      'https://login.123pan.com/api/user/sign_in',
      username.includes('@')
        ? { mail: username, password, type: 2 }
        : { passport: username, password, remember: true }
    )
    if (rev !== this.revision) throw new Error('登录已取消')
    if (reply.code !== 200 || !reply.data?.token)
      throw new Error(reply.message || '123 云盘登录失败')
    this.expired = false
    this.account = { username, password, token: reply.data.token }
    this.folders.clear()
    // 不可加密时仅本次会话使用，禁止把密码明文落盘。
    setSetting(
      this.key,
      safeStorage.isEncryptionAvailable() ? encryptSecret(JSON.stringify(this.account)) : null
    )
    return this.status()
  }
  private async call(
    path: string,
    params: Record<string, string> = {},
    body?: object,
    retry = true
  ): Promise<NonNullable<Reply['data']>> {
    const account = this.account
    if (this.expired || !account?.token) throw new Error('123 云盘未登录')
    const reply = await api.run(() => {
      if (this.expired || this.account?.username !== account.username) throw new Error('账号已切换')
      const query = new URLSearchParams({ ...params, ...queryFields(path) })
      return request(origin + path + '?' + query, body, this.account.token)
    })
    if (reply.code === 401 && retry && this.account === account) {
      this.refreshing ??= this.login(account.username, account.password)
        .then(() => {})
        .finally(() => {
          this.refreshing = undefined
        })
      try {
        await this.refreshing
      } catch (error) {
        if (this.account === account && /密码|登录失败|认证|401/.test(String(error))) this.expire()
        throw error
      }
      return this.call(path, params, body, false)
    }
    if (this.account?.username !== account.username) throw new Error('账号已切换')
    if (reply.code === 401 || reply.code === 1001) this.expire()
    if (reply.code === 429) throw new Error('123 云盘请求受限，请稍后再试（429）')
    if (reply.code !== 0 || !reply.data) throw new Error(reply.message || '123 云盘请求失败')
    return reply.data
  }
  private expire(): never {
    this.expired = true
    broadcast('cloud:session', { provider: '123', loggedIn: false })
    broadcast('cloud:notice', {
      kind: 'session',
      provider: '123',
      message: '123 云盘登录已失效，请重新登录'
    })
    throw new Error('123 云盘登录已失效，请重新登录')
  }
  async capacity() {
    const data = await this.call('/b/api/user/info')
    const total = Number(data.SpaceSize ?? 0)
    return { total, free: Math.max(0, total - Number(data.SpaceUsed ?? 0)) }
  }
  async list(folder: string, beforePage?: () => Promise<void>): Promise<CloudEntry[]> {
    if (!/^\d+$/.test(folder)) throw new Error('123 云盘目录编号无效')
    const result: CloudEntry[] = []
    const items = new Map<number, Item>()
    for (let page = 1; ; page++) {
      await beforePage?.()
      const data = await lists.run(() =>
        this.call('/b/api/file/list/new', {
          driveId: '0',
          limit: '100',
          next: '0',
          orderBy: 'file_id',
          orderDirection: 'desc',
          parentFileId: folder,
          trashed: 'false',
          SearchData: '',
          Page: String(page),
          OnlyLookAbnormalFile: '0',
          event: 'homeListFile',
          operateType: '4',
          inDirectSpace: 'false'
        })
      )
      if (!Array.isArray(data.InfoList)) throw new Error('123 云盘目录响应不完整')
      for (const item of data.InfoList) {
        if (!Number.isSafeInteger(item.FileId) || !item.FileName || items.has(item.FileId))
          throw new Error('123 云盘目录项无效或重复，请重试')
        items.set(item.FileId, item)
        const isDir = item.Type === 1
        result.push({
          id: isDir ? String(item.FileId) : folder + '-' + item.FileId,
          name: item.FileName,
          size: Number(item.Size || 0),
          isDir,
          mtime: Date.parse(item.UpdateAt ?? '') || undefined
        })
      }
      if (
        !data.InfoList.length ||
        String(data.Next) === '-1' ||
        (data.Total && result.length >= data.Total)
      ) {
        if (data.Total && result.length < data.Total) throw new Error('123 云盘目录分页不完整')
        break
      }
    }
    this.folders.set(folder, items)
    if (this.folders.size > 24) this.folders.delete(this.folders.keys().next().value!)
    return result
  }
  async download(id: string): Promise<{ url: string; headers: Record<string, string> }> {
    const [parent, file] = id.split('-')
    if (!this.folders.get(parent)?.has(Number(file))) await this.list(parent)
    const item = this.folders.get(parent)?.get(Number(file))
    if (!item || item.Type === 1) throw new Error('文件已移动，请完整扫描书库')
    const info = await this.call(
      '/b/api/file/download_info',
      {},
      {
        driveId: 0,
        etag: item.Etag ?? '',
        fileId: item.FileId,
        fileName: item.FileName,
        s3keyFlag: item.S3KeyFlag ?? '',
        size: item.Size ?? 0,
        type: 0
      }
    )
    if (!info.DownloadUrl) throw new Error('123 云盘未返回下载地址')
    const shell = downloadAddress(info.DownloadUrl)
    const params = shell.searchParams.get('params')
    const inner = params
      ? downloadAddress(Buffer.from(params.replace(/ /g, '+'), 'base64').toString())
      : shell
    const probe = await fetch(inner, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': headers['User-Agent'], Referer: origin + '/' }
    })
    let target = probe.headers.get('location')
    if (probe.ok && probe.headers.get('content-type')?.includes('json')) {
      target =
        ((await probe.json()) as { data?: { redirect_url?: string } }).data?.redirect_url ?? null
    } else await probe.body?.cancel()
    if (probe.headers.get('content-type')?.includes('json') && !target)
      throw new Error('123 云盘下载地址响应不完整')
    if (!probe.ok && !target) throw new Error('123 云盘下载地址解析失败')
    return {
      url: target ? downloadAddress(target, inner).href : inner.href,
      headers: { 'User-Agent': headers['User-Agent'], Referer: shell.origin + '/' }
    }
  }
}

const sessions = new Map<string, Pan123>()
export function panSession(id: string): Pan123 {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('123 云盘账号标识无效')
  if (!sessions.has(id)) sessions.set(id, new Pan123(id))
  return sessions.get(id)!
}
export function panIds(): string[] {
  return [...sessions.keys()].filter((id) => sessions.get(id)?.status().loggedIn)
}
