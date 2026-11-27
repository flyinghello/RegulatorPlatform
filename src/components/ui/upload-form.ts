export function uploadForm<T>(url: string, data: FormData, onProgress: (value: number) => void, method = 'POST'): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open(method, url)
    request.withCredentials = true
    request.timeout = 30 * 60 * 1000
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(100, Math.round(event.loaded * 100 / event.total)))
    }
    request.onerror = () => reject(new Error('网络中断，请检查连接后重试。'))
    request.onabort = () => reject(new Error('上传已取消。'))
    request.ontimeout = () => reject(new Error('上传等待超过 30 分钟，请检查网络后重试。'))
    request.onload = () => {
      const body = (() => { try { return JSON.parse(request.responseText) as { detail?: unknown } } catch { return null } })()
      if (request.status < 200 || request.status >= 300) {
        const detail = body?.detail
        reject(new Error(request.status === 401 || request.status === 403 ? '没有管理权限，请重新登录管理员账号。' : typeof detail === 'string' ? detail : `上传失败（${request.status}），请重试。`))
        return
      }
      onProgress(100)
      resolve(body as T)
    }
    request.send(data)
  })
}
