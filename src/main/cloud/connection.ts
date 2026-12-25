import type { ConnectionState } from '../../shared/types'

// 网络中断、超时与限流均保留账号，只有认证错误提示重新登录。
export async function checkConnection(
  probe: () => Promise<unknown>,
  timeout = 8000
): Promise<ConnectionState> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      probe(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('连接超时')), timeout)
      })
    ])
    return 'online'
  } catch (error) {
    const msg = String(error)
    if (/限流|频繁|429|990007|RatesExceed/i.test(msg)) return 'limited'
    if (
      /认证失败|未登录|登录.*失效|登录超时|请先登录|没有登录|密码错误|401|990001|InvalidSessionKey|InvalidAccessToken|SessionUserNotExists|InvalidSSO|SessionKeyNotFound/i.test(
        msg
      )
    )
      return 'expired'
    if (/超时|timeout|timed out/i.test(msg)) return 'timeout'
    return 'offline'
  } finally {
    clearTimeout(timer)
  }
}
