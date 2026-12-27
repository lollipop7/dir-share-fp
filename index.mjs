// 目录共享（大肥鱼 / Fish Pocket 版）
//
// 把引擎沙盒里的目录通过 FTP + WebDAV 转发出来，用另一台设备或别的 App
// （FE File Explorer、Documents、MT 管理器、电脑上的 Finder / 资源管理器）
// 直接挂载读写。纯 Node，零第三方依赖。
//
// 跟 dsh-Go 那版（xqe-bkflda/dshgo-dir-share）的差别只有两处：
//   1. 目录：dsh-Go 有 /root、/sdcard；iOS 上是 App 沙盒，换成
//      workspace / .dsh / Documents / 容器根（见 lib/server.mjs 顶部常量）。
//   2. UI：dsh-Go 有 ctx.dshGo 面板；大肥鱼没有面板接口，所以改成
//      独立后台面板 lib/admin.mjs（127.0.0.1:8090）+ 引擎路由 /api/dir-share
//      + $DSH_HOME/dir-share.json 配置 + 挂载根目录里一份使用说明。

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createShare, lanAddresses, setCustomRoot, setLinks, WORKSPACE, HOME_ROOT, SDCARD } from './lib/server.mjs'
import { startAdmin } from './lib/admin.mjs'

export const name = 'dir-share'

const ROUTE = '/api/dir-share'
const DSH_HOME = process.env.DSH_HOME || HOME_ROOT
const CONFIG_FILE = process.env.DIR_SHARE_CONFIG || path.join(DSH_HOME, 'dir-share.json')
// 说明文件写到「当前挂载的那个目录」里，用户通过 FTP/WebDAV 或面板第一眼就能看到
const NOTE_NAME = '目录共享-使用说明.txt'
function notePath(cfg) {
  const base = cfg && cfg.mode === 'custom' && cfg.rootPath ? cfg.rootPath : (WORKSPACE || DSH_HOME)
  try { fs.mkdirSync(base, { recursive: true }) } catch {}
  return path.join(base, NOTE_NAME)
}

// 配置版本：2 = 账号密码都叫 mt（老版本是随机 10 位十六进制）。
const SCHEMA = 5

const DEFAULTS = {
  // 默认 'custom'：挂一个指定目录，默认就是大肥鱼工作台
  //   <容器>/Library/Application Support/dsh-ios/root/home/dsh/.dsh/bot/workspace
  // 找不到就依次回退（见 pickRoot），不会给个空壳。
  mode: 'custom',      // custom | links | fsroot | both | workspace | documents | root(.dsh)
  rootPath: '',
  // 快捷方式导航：根目录下摆一排「门」，去哪个目录点哪个
  links: [],
  // 后台面板：独立端口，只绑 127.0.0.1，手机浏览器直接开 http://127.0.0.1:8090
  adminPort: 8090,
  adminEnabled: true,
  ftpPort: 2121,
  davPort: 8081,
  user: 'mt',
  v: SCHEMA,
  // 账号和密码默认都叫 mt：本机 127.0.0.1 用，怎么好记怎么来。
  // 想改就改这里，或在 dsh/dir-share.json 里改完重启引擎。
  pass: 'mt',
  anonymous: false,
  readOnly: false,
  autoStart: true,
}

const MODE_LABEL = {
  workspace: '工作区（workspace）',
  root: 'DSH 配置（.dsh）',
  custom: '自定义目录（默认：大肥鱼工作台）',
  both: '工作区 + 文稿',
  documents: '文稿（Documents）',
  fsroot: 'App 容器根（/）',
  links: '快捷方式导航（多目录入口）',
}

/** 快捷方式导航的默认入口：只留真实存在的。 */
function defaultLinks() {
  const home = process.env.DSH_HOME || HOME_ROOT
  const cands = [
    ['工作台', path.join(home, 'bot', 'workspace')],
    ['文稿', SDCARD],
    ['DSH 配置', home],
    ['App 容器根', '/'],
  ]
  const out = []
  for (const [name, p] of cands) {
    try { if (fs.statSync(p).isDirectory()) out.push({ name, path: path.resolve(p) }) } catch {}
  }
  return out
}

function loadConfig() {
  let disk = {}
  try { disk = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) } catch {}
  const cfg = { ...DEFAULTS, ...disk }
  // 看的是磁盘上那份（DEFAULTS 里已经有 v，不能拿合并后的判断）
  if (disk.v !== SCHEMA) {
    // 从老版本升上来：把随机密码一次换成 mt，之后用户自己改的不再动。
    cfg.user = DEFAULTS.user
    cfg.pass = DEFAULTS.pass
    cfg.mode = DEFAULTS.mode
    cfg.v = SCHEMA
    saveConfig(cfg)
  }
  if (!cfg.pass) {
    cfg.pass = DEFAULTS.pass
    saveConfig(cfg)
  }
  return cfg
}

function saveConfig(cfg) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true })
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2))
  } catch {}
}

/** 要挂的目录：配置里写了就用它；没写就从几个候选里挑第一个真实存在的。
 *  大肥鱼的文件在 <容器>/Library/Application Support/dsh-ios/root/home/dsh/.dsh/bot/workspace
 *  （引擎把 DSH_HOME 设成 .../home/dsh/.dsh），不同版本布局略有差别，所以逐个试。 */
function pickRoot(cfg) {
  const home = process.env.DSH_HOME || HOME_ROOT
  const candidates = [
    cfg.rootPath,
    path.join(home, 'bot', 'workspace'),
    path.join(home, '..', 'workspace'),
    path.join(HOME_ROOT, 'workspace'),
    WORKSPACE,
    SDCARD,
  ].filter((p) => typeof p === 'string' && p)
  for (const p of candidates) {
    try { if (fs.statSync(p).isDirectory()) return path.resolve(p) } catch {}
  }
  return ''
}

function fmtBytes(n) {
  if (!n) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

function addrFor(cfg) {
  const lan = lanAddresses()
  const host = lan[0]?.address || '127.0.0.1'
  return {
    host,
    ftpLocal: `ftp://127.0.0.1:${cfg.ftpPort}`,
    davLocal: `http://127.0.0.1:${cfg.davPort}`,
    ftp: `ftp://${host}:${cfg.ftpPort}`,
    dav: `http://${host}:${cfg.davPort}`,
    all: lan,
  }
}

/** 挂载目录里那份人读的说明：App 文件页、FTP 第一眼就能看到。 */
function writeNote(cfg, share) {
  const a = addrFor(cfg)
  const lanLines = a.all.length
    ? a.all.slice(0, 3).flatMap((x) => [
        `  FTP      ftp://${cfg.user}:${cfg.pass}@${x.address}:${cfg.ftpPort}`,
        `  WebDAV   http://${cfg.user}:${cfg.pass}@${x.address}:${cfg.davPort}`,
      ])
    : ['  （当前没连上 WiFi，拿不到局域网地址）']
  const lines = [
    '目录共享 · 使用说明（自动生成，可随时删）',
    '========================================',
    '',
    `状态：${share.running ? '已启动' : '已停止'}`,
    `共享目录：${MODE_LABEL[cfg.mode] || cfg.mode}${cfg.rootPath ? '  →  ' + cfg.rootPath : ''}`,
    `权限：${cfg.readOnly ? '只读' : '可读写'}`,
    '',
    '【一、账号密码（记住这两个）】',
    `  账号：${cfg.user}`,
    `  密码：${cfg.pass}`,
    '',
    '【二、后台面板 —— 改目录、改密码、启停都在这】',
    `  http://127.0.0.1:${cfg.adminPort}`,
    '  只能在 iPhone 上用 Safari 打开；面板里能一层层点目录换挂载、能改账号密码。',
    '',
    '【三、这台 iPhone 上的 App 连（本机）】',
    `  FTP      ftp://127.0.0.1:${cfg.ftpPort}`,
    `  WebDAV   http://127.0.0.1:${cfg.davPort}`,
    '  带密码的直连（Safari 能直接打开看文件）：',
    `  WebDAV   http://${cfg.user}:${cfg.pass}@127.0.0.1:${cfg.davPort}/`,
    '',
    '【四、同一 WiFi 的电脑 / 平板连（局域网）】',
    ...lanLines,
    '  连不上就去：iPhone 设置 → 大肥鱼 → 本地网络 → 打开开关。',
    '',
    '【五、用哪个 App 连】',
    '  iPhone：自带「文件」不支持 FTP/WebDAV，用 FE File Explorer / Documents / Owlfiles，',
    '          新建 FTP 连接填上面的地址、端口、账号、密码。',
    '  电脑：Windows 资源管理器「映射网络驱动器」填 WebDAV 地址；',
    '        Mac 访达「前往 → 连接服务器」填 WebDAV 地址。',
    '',
    '【六、快捷方式导航（想一次看多个目录就开这个）】',
    '  面板「切目录模式」→「快捷方式导航」，根目录下会直接多出几个入口：',
    ...(cfg.links && cfg.links.length
      ? cfg.links.map((x) => `    · ${x.name}  →  ${x.path}`)
      : ['    （还没生成，切一次模式就会自动建）']),
    '  点进去就是真实目录，可以正常读写；不用来回改挂载。',
    '',
    '【七、常见问题】',
    '  · 目录是空的：面板里「挂载目录」点进你要的目录 → 「挂到当前目录」。',
    '  · 端口变了：本文件里的数字就是当前真实端口（被占会自动 +1）。',
    '  · 连不上：先看面板状态是不是「已启动」。',
    '  · 忘了密码：面板「改账号密码」里能看能改。',
    '',
    `配置文件：${CONFIG_FILE}`,
    `已传输：${fmtBytes(share.bytes)}   请求数：${share.hits}`,
    `生成时间：${new Date().toLocaleString('zh-CN')}`,
  ]
  try {
    const out = notePath(cfg)
    fs.writeFileSync(out, lines.join('\n') + '\n')
  } catch {}
}

const json = (value, status = 200) =>
  new Response(JSON.stringify(value, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>目录共享</title>
<style>
body{font:16px -apple-system,"PingFang SC",sans-serif;padding:18px;background:#0f1115;color:#e8eaed;line-height:1.6}
h2{margin:0 0 12px;font-size:20px}
.card{background:#181b21;border-radius:14px;padding:14px 16px;margin:0 0 12px}
code{background:#000;padding:2px 6px;border-radius:6px;color:#7cc4ff;word-break:break-all}
button{font:inherit;padding:10px 16px;border-radius:10px;border:0;background:#2d6cdf;color:#fff;margin-right:8px}
button.ghost{background:#2a2f38}
.mut{color:#9aa0a6;font-size:14px}
</style>
<div class="card"><h2>目录共享</h2><div id="stat" class="mut">读取中…</div></div>
<div class="card"><div id="addr"></div></div>
<div class="card">
  <button onclick="act('start')">启动</button>
  <button class="ghost" onclick="act('stop')">停止</button>
  <button class="ghost" onclick="act('readonly')">切只读/可写</button>
  <button class="ghost" onclick="act('mode')">换目录</button>
  <button class="ghost" onclick="refresh()">刷新</button>
</div>
<script>
async function act(action){await fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action})});refresh()}
async function refresh(){
  const r = await (await fetch(location.pathname + '?json=1')).json()
  document.getElementById('stat').textContent =
    (r.running?'已启动':'已停止') + ' · ' + r.modeLabel + ' · ' + (r.readOnly?'只读':'可读写')
    + ' · 已传输 ' + r.bytes + ' · 请求 ' + r.hits
  document.getElementById('addr').innerHTML =
    '<div class="mut">本机（同一台 iPhone）</div>'
    + '<div>FTP <code>' + r.ftpLocal + '</code></div>'
    + '<div>WebDAV <code>' + r.davLocal + '</code></div>'
    + '<div class="mut" style="margin-top:10px">同一 WiFi 的其他设备</div>'
    + '<div>FTP <code>' + r.ftp + '</code></div>'
    + '<div>WebDAV <code>' + r.dav + '</code></div>'
    + '<div style="margin-top:10px">账号 <code>' + r.user + '</code> 密码 <code>' + r.pass + '</code></div>'
    + (r.log&&r.log.length ? '<div class="mut" style="margin-top:12px">最近：' + r.log.slice(0,6).map(x=>x.text).join(' · ') + '</div>' : '')
}
refresh()
</script>`

const MODE_ORDER = ['custom', 'links', 'fsroot', 'both', 'workspace', 'documents', 'root']

export default class DirShare {
  static inject = ['connection']

  constructor(ctx) {
    const cfg = loadConfig()
    if (cfg.mode === 'custom' && !cfg.rootPath) {
      cfg.rootPath = pickRoot(cfg)
      saveConfig(cfg)
    }
    setCustomRoot(cfg.rootPath)
    if (!Array.isArray(cfg.links) || !cfg.links.length) {
      cfg.links = defaultLinks()
      saveConfig(cfg)
    }
    setLinks(cfg.links)
    const share = createShare(cfg)

    const bump = async () => {
      // 端口被占（引擎重启时旧监听还在同一个进程里）就往后挪
      for (let i = 0; i < 60; i++) {
        const errors = await share.start()
        if (errors.length === 0 || !errors.some((e) => e.includes('EADDRINUSE'))) return errors
        await share.stop()
        cfg.ftpPort = cfg.ftpPort >= 2199 ? 2121 : cfg.ftpPort + 1
        cfg.davPort = cfg.davPort >= 8099 ? 8081 : cfg.davPort + 1
        share.cfg.ftpPort = cfg.ftpPort
        share.cfg.davPort = cfg.davPort
      }
      return ['FTP 端口连续被占，已放弃']
    }

    // 面板改目录/模式/账号后，立刻生效（不用重启引擎）
    const applyMount = (p) => {
      cfg.mode = 'custom'
      cfg.rootPath = path.resolve(String(p))
      share.cfg.mode = 'custom'
      setCustomRoot(cfg.rootPath)
      saveConfig(cfg)
      writeNote(cfg, share)
    }
    const applyMode = (m) => {
      cfg.mode = m
      share.cfg.mode = m
      if (m === 'custom' && !cfg.rootPath) cfg.rootPath = pickRoot(cfg)
      setCustomRoot(cfg.rootPath)
      setLinks(Array.isArray(cfg.links) && cfg.links.length ? cfg.links : defaultLinks())
      saveConfig(cfg)
      writeNote(cfg, share)
    }
    const applyCreds = () => {
      share.cfg.user = cfg.user
      share.cfg.pass = cfg.pass
      saveConfig(cfg)
      writeNote(cfg, share)
    }

    ctx.effect(() => {
      if (cfg.adminEnabled === false) return () => {}
      let server = null
      let port = cfg.adminPort
      const open = async () => {
        for (let i = 0; i < 10 && !server; i++) {
          server = await startAdmin({ cfg, share, onMount: applyMount, onMode: applyMode, onCreds: applyCreds, port })
          if (!server) port += 1
        }
        cfg.adminPort = port
        share.hit(server ? `后台 127.0.0.1:${port}` : '后台端口都被占，没起来')
        writeNote(cfg, share)
      }
      void open()
      return () => { if (server) server.close() }
    }, 'dir-share: admin')

    ctx.effect(() => {
      if (!cfg.autoStart) return () => {}
      void bump().then((errors) => {
        share.hit(errors.length ? `启动失败：${errors.join(' / ')}` : '已启动')
        saveConfig(cfg)
        writeNote(cfg, share)
      })
      return () => { void share.stop() }
    }, 'dir-share: servers')

    ctx.effect(() => ctx.connection.fetch.register({
      path: ROUTE,
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        if (request.method === 'POST') {
          let body = {}
          try { body = await request.json() } catch {}
          const action = body?.action
          if (action === 'start') {
            await bump()
          } else if (action === 'stop') {
            await share.stop()
          } else if (action === 'readonly') {
            cfg.readOnly = !cfg.readOnly
            share.cfg.readOnly = cfg.readOnly
          } else if (action === 'mode') {
            const i = MODE_ORDER.indexOf(cfg.mode)
            cfg.mode = MODE_ORDER[(i + 1) % MODE_ORDER.length]
            share.cfg.mode = cfg.mode
          } else if (action === 'restart') {
            await share.stop()
            await bump()
          }
          saveConfig(cfg)
          writeNote(cfg, share)
        }
        // 浏览器直接打开就是页面；要机器读的状态走 ?json=1。
        // （不靠 Accept 判断：引擎转发的请求头不一定带着它，之前就会掉成一串文本。）
        let wantsJson = false
        try { wantsJson = new URL(request.url, 'http://x').searchParams.get('json') === '1' } catch {}
        if (request.method === 'GET' && !wantsJson) {
          return new Response(PAGE, {
            headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
          })
        }
        const a = addrFor(cfg)
        return json({
          running: share.running,
          mode: cfg.mode,
          modeLabel: MODE_LABEL[cfg.mode] || cfg.mode,
          readOnly: cfg.readOnly,
          autoStart: cfg.autoStart,
          user: cfg.user,
          pass: cfg.pass,
          bytes: fmtBytes(share.bytes),
          hits: share.hits,
          log: share.log.slice(0, 10),
          ftpLocal: a.ftpLocal,
          davLocal: a.davLocal,
          ftp: a.ftp,
          dav: a.dav,
          lan: a.all,
        })
      },
    }), 'dir-share: route')
  }
}
