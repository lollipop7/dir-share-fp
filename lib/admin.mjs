// 后台面板：绑在 127.0.0.1 的独立端口上，不经过引擎的 HTTP 服务
// （引擎那条路由要 App 自己的令牌，浏览器打不开，所以另开一个）。
//
//   GET  /                   面板（手机浏览器直接开）
//   GET  /api                当前状态 JSON
//   GET  /api/ls?path=...    列目录，供面板里挑挂载点
//   POST /api                {action: start|stop|readonly|mount|creds|mode, ...}

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { lanAddresses } from './server.mjs'

const PAGE = String.raw`<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>目录共享后台</title>
<style>
:root{color-scheme:dark}
body{font:16px -apple-system,"PingFang SC",sans-serif;margin:0;padding:16px 14px 40px;background:#0f1115;color:#e8eaed}
h1{font-size:20px;margin:0 0 4px}
.sub{color:#9aa0a6;font-size:13px;margin-bottom:14px}
.card{background:#181b21;border-radius:14px;padding:14px;margin-bottom:12px}
.row{display:flex;justify-content:space-between;gap:10px;padding:6px 0;font-size:15px}
.row .k{color:#9aa0a6}
code{background:#000;padding:2px 6px;border-radius:6px;color:#7cc4ff;word-break:break-all;font-size:13px}
button{font:inherit;padding:10px 14px;border-radius:10px;border:0;background:#2d6cdf;color:#fff;margin:4px 6px 0 0}
button.g{background:#2a2f38}
input{font:inherit;padding:9px 10px;border-radius:9px;border:1px solid #333;background:#0c0e12;color:#e8eaed;width:100%;box-sizing:border-box}
.hint{color:#9aa0a6;font-size:13px;margin-top:8px;line-height:1.5}
.dir{padding:11px 4px;border-bottom:1px solid #23262c;display:flex;justify-content:space-between;gap:8px;align-items:center}
.dir:last-child{border-bottom:0}
.dir b{font-weight:500;word-break:break-all}
.mini{font-size:13px;padding:6px 10px;border-radius:8px;background:#2a2f38}
.ok{color:#6ee7a8}.no{color:#f28b82}
</style>
<h1>目录共享后台</h1>
<div class="sub" id="sub">读取中…</div>

<div class="card">
  <div class="row"><span class="k">状态</span><span id="run">—</span></div>
  <div class="row"><span class="k">根目录</span><span id="root" style="text-align:right;max-width:60%"><code id="rootPath">—</code></span></div>
  <div class="row"><span class="k">FTP</span><span><code id="ftp"></code></span></div>
  <div class="row"><span class="k">WebDAV</span><span><code id="dav"></code></span></div>
  <div class="row"><span class="k">账号 / 密码</span><span><code id="creds"></code></span></div>
  <button onclick="act('start')">启动</button>
  <button class="g" onclick="act('stop')">停止</button>
  <button class="g" onclick="act('readonly')">切只读/可写</button>
</div>

<div class="card">
  <div style="margin-bottom:6px">局域网直连（同 WiFi 的电脑 / 平板用）</div>
  <div id="lanWrap" class="hint" style="margin:0">读取中…</div>
  <div class="hint">地址里已经带好账号密码。第一次连不上，去 iPhone 设置 → 大肥鱼 → 本地网络，把开关打开。</div>
</div>

<div class="card">
  <div style="margin-bottom:8px">挂载目录</div>
  <div id="crumb" class="hint" style="margin-top:0"></div>
  <div id="list" style="margin:8px 0"></div>
  <button onclick="mountHere()">挂到当前目录</button>
  <div class="hint">点进目录一层层走，找到你要的地方再点「挂到当前目录」。挂载立刻生效，不用重启引擎。</div>
</div>

<div class="card">
  <div style="margin-bottom:8px">改账号密码</div>
  <input id="u" placeholder="账号" autocomplete="off">
  <div style="height:8px"></div>
  <input id="p" placeholder="密码" autocomplete="off">
  <button onclick="saveCreds()">保存</button>
  <div class="hint">改完客户端要重新登录一次。</div>
</div>

<div class="card">
  <div style="margin-bottom:8px">切目录模式</div>
  <button class="g" onclick="actMode('custom')">自定义</button>
  <button class="g" onclick="actMode('links')">快捷方式导航</button>
  <button class="g" onclick="actMode('fsroot')">容器根 /</button>
  <button class="g" onclick="actMode('both')">工作区+文稿</button>
  <button class="g" onclick="actMode('documents')">文稿</button>
  <button class="g" onclick="actMode('root')">.dsh 配置</button>
</div>

<div class="card"><div id="log" class="hint"></div></div>

<script>
let cur = ''
async function j(url, body){
  const r = await fetch(url, body ? {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)} : {})
  return r.json()
}
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
async function refresh(){
  const s = await j('/api')
  document.getElementById('sub').textContent = s.modeLabel + ' · ' + (s.readOnly ? '只读' : '可读写')
  const run = document.getElementById('run')
  run.textContent = s.running ? '已启动' : '已停止'
  run.className = s.running ? 'ok' : 'no'
  document.getElementById('rootPath').textContent = s.rootPath || '（自动）'
  document.getElementById('ftp').textContent = s.ftpLocal
  document.getElementById('dav').textContent = s.davLocal
  document.getElementById('creds').textContent = s.user + ' / ' + s.pass
  renderLan(s)
  document.getElementById('u').value = s.user
  document.getElementById('p').value = s.pass
  document.getElementById('log').textContent = (s.log||[]).map(x=>x.text).join(' · ')
  if (!cur) cur = s.rootPath || '/'
  await ls(cur)
}
async function ls(p){
  const d = await j('/api/ls?path=' + encodeURIComponent(p))
  cur = d.path
  document.getElementById('crumb').innerHTML = '<code>' + esc(d.path) + '</code>'
  const list = document.getElementById('list')
  list.innerHTML = ''
  if (d.parent && d.parent !== d.path) {
    const up = document.createElement('div'); up.className='dir'
    up.innerHTML = '<b>..</b><button class="mini" data-p="'+esc(d.parent)+'">上一层</button>'
    list.appendChild(up)
  }
  for (const it of d.dirs) {
    const el = document.createElement('div'); el.className='dir'
    el.innerHTML = '<b>' + esc(it.name) + '</b><button class="mini" data-p="' + esc(it.path) + '">进入</button>'
    list.appendChild(el)
  }
  if (!d.dirs.length && !d.parent) list.innerHTML = '<div class="hint">（这里没有子目录）</div>'
  list.querySelectorAll('button[data-p]').forEach(b => b.onclick = () => ls(b.dataset.p))
}
function renderLan(s){
  const w = document.getElementById('lanWrap')
  if (!s.ips || !s.ips.length) { w.textContent = '当前无局域网地址（可能没连 WiFi）'; return }
  let h = ''
  for (let i = 0; i < s.ips.length; i++) {
    h += '<div style="padding:8px 0;border-bottom:1px solid #23262c">'
    h += '<div style="color:#9aa0a6;font-size:13px;margin-bottom:4px">' + esc(s.ips[i]) + ' <button class="mini" data-copy="'
      + esc(s.lanFtp[i] + '\n' + s.lanDav[i]) + '">复制两条</button></div>'
    h += '<div style="margin-bottom:4px"><code>' + esc(s.lanFtp[i]) + '</code></div>'
    h += '<div><code>' + esc(s.lanDav[i]) + '</code></div>'
    h += '</div>'
  }
  w.innerHTML = h
  w.querySelectorAll('button[data-copy]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = '已复制' } catch { b.textContent = '长按手抄' }
  })
}
async function act(a){ await j('/api', {action:a}); refresh() }
async function actMode(m){ await j('/api', {action:'mode', mode:m}); refresh() }
async function mountHere(){ await j('/api', {action:'mount', path:cur}); refresh() }
async function saveCreds(){
  await j('/api', {action:'creds', user:document.getElementById('u').value, pass:document.getElementById('p').value})
  refresh()
}
refresh()
</script>`

const json = (v, status = 200) => ({
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify(v),
})

/** 相对路径收口：面板里只允许看以 / 开头的绝对路径，且必须是目录。 */
function listDirs(p) {
  const abs = path.resolve(p || '/')
  let names = []
  try {
    names = fs.readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isDirectory() || e.isSymbolicLink())
      .map((e) => e.name)
      .filter((n) => !n.startsWith('.'))
      .sort((a, b) => a.localeCompare(b, 'zh'))
  } catch {
    return null
  }
  const dirs = []
  for (const n of names) {
    const child = path.join(abs, n)
    try { if (fs.statSync(child).isDirectory()) dirs.push({ name: n, path: child }) } catch {}
  }
  return { path: abs, parent: abs === '/' ? '' : path.dirname(abs), dirs }
}

export function startAdmin({ cfg, share, onMount, onMode, onCreds, port }) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const send = ({ status, headers, body }) => { res.writeHead(status, headers); res.end(body) }

    if (req.method === 'POST' && url.pathname === '/api') {
      let body = {}
      try {
        const raw = await new Promise((ok, bad) => {
          let buf = ''
          req.on('data', (c) => { buf += c; if (buf.length > 1e6) bad(new Error('too big')) })
          req.on('end', () => ok(buf))
          req.on('error', bad)
        })
        body = raw ? JSON.parse(raw) : {}
      } catch { body = {} }

      if (body.action === 'start') await share.start()
      else if (body.action === 'stop') await share.stop()
      else if (body.action === 'readonly') {
        cfg.readOnly = !cfg.readOnly
        share.cfg.readOnly = cfg.readOnly
      } else if (body.action === 'mount' && typeof body.path === 'string') {
        onMount(path.resolve(body.path))
      } else if (body.action === 'mode' && typeof body.mode === 'string') {
        onMode(body.mode)
      } else if (body.action === 'creds') {
        if (typeof body.user === 'string' && body.user) cfg.user = body.user
        if (typeof body.pass === 'string' && body.pass) cfg.pass = body.pass
        share.cfg.user = cfg.user
        share.cfg.pass = cfg.pass
        onCreds()
      }
      return send(json({ ok: true }))
    }

    if (url.pathname === '/api/ls') {
      const d = listDirs(url.searchParams.get('path') || '/')
      if (!d) return send(json({ path: url.searchParams.get('path') || '/', parent: '', dirs: [] }))
      return send(json(d))
    }

    if (url.pathname === '/api') {
      const cfgNow = cfg
      const ips = lanAddresses().map((x) => x.address).slice(0, 3)
      return send(json({
        running: share.running,
        mode: cfgNow.mode,
        rootPath: cfgNow.rootPath,
        modeLabel: {
          custom: '自定义目录', links: '快捷方式导航', fsroot: '容器根 /', both: '工作区 + 文稿',
          workspace: '工作区', documents: '文稿', root: '.dsh 配置',
        }[cfgNow.mode] || cfgNow.mode,
        readOnly: cfgNow.readOnly,
        user: cfgNow.user,
        pass: cfgNow.pass,
        ftpLocal: `ftp://127.0.0.1:${cfgNow.ftpPort}`,
        davLocal: `http://127.0.0.1:${cfgNow.davPort}`,
        lan: [{ name: 'panel', address: `127.0.0.1:${port}` }],
        panel: `http://127.0.0.1:${port}`,
        ips,
        lanFtp: ips.map((ip) => `ftp://${cfgNow.user}:${cfgNow.pass}@${ip}:${cfgNow.ftpPort}`),
        lanDav: ips.map((ip) => `http://${cfgNow.user}:${cfgNow.pass}@${ip}:${cfgNow.davPort}`),
        log: share.log.slice(0, 8),
      }))
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(PAGE)
    }

    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found')
  })

  return new Promise((ok) => {
    server.once('error', () => ok(null))
    server.listen(port, '127.0.0.1', () => { server.unref(); ok(server) })
  })
}
