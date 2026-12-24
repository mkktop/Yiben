import type { DavAccount } from '../../shared/types'
import { getLibrary, listLibraries, openDb, setLibrarySource } from '../db'
import { getSetting, setSetting } from '../settings'
import { decryptSecret, encryptSecret } from '../util/secret'
import { normalizeWebDavUrl, webdavMountIdentity } from './client'

interface Connection {
  url: string
  username: string
  password: string
}

const key = 'webdav-accounts'
const saved = (): Record<string, Connection> => getSetting(key, {})

/** 旧版只保存挂载地址，升级时以原挂载为浏览根，不擅自扩大访问范围。 */
export function davAccounts(): DavAccount[] {
  const accounts = saved()
  for (const lib of listLibraries()) {
    if (lib.kind !== 'webdav' || lib.source_id) continue
    const config = getSetting<Connection | null>(`webdav:${lib.id}`, null)
    if (!config) continue
    const id = webdavMountIdentity(config.url, config.username)
    accounts[id] ??= config
    setSetting(key, accounts)
    setLibrarySource(lib.id, id)
  }
  return Object.entries(accounts).map(([id, { url, username }]) => ({ id, url, username }))
}

export function davConnection(id: string): Connection {
  const accounts = saved()
  if (!Object.hasOwn(accounts, id)) throw new Error('WebDAV 账号不存在')
  const account = accounts[id]
  return { ...account, password: decryptSecret(account.password) }
}

/** 仅在验证成功后调用。密码变动同时更新该账号的各挂载。 */
export function saveDavAccount(config: Connection): string {
  const url = normalizeWebDavUrl(config.url)
  const { username } = config
  const id = webdavMountIdentity(url, username)
  const password = encryptSecret(config.password)
  openDb().transaction(() => {
    setSetting(key, { ...saved(), [id]: { url, username, password } })
    for (const lib of listLibraries()) {
      if (lib.kind !== 'webdav' || lib.source_id !== id) continue
      const name = `webdav:${lib.id}`
      const old = getSetting<Connection | null>(name, null)
      if (old) setSetting(name, { ...old, password })
    }
  })()
  return id
}

export function forgetDavAccount(id: string): void {
  const accounts = saved()
  delete accounts[id]
  setSetting(key, accounts)
}

export function syncDavMount(id: number, oldPath?: string): void {
  const lib = getLibrary(id)
  const config = getSetting<Connection | null>(`webdav:${id}`, null)
  if (!lib || !config) return
  const source = oldPath === lib.path && lib.source_id ? saved()[lib.source_id] : null
  setLibrarySource(
    id,
    saveDavAccount({
      ...config,
      url: source?.url ?? config.url,
      password: decryptSecret(config.password)
    })
  )
}
