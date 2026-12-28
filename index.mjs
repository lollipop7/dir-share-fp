// 目录共享 · 极简版（大肥鱼 / Fish Pocket）
//
// 只干一件事：给你一个网页，能看、能下载、能删大肥鱼沙盒里的文件。
//   iPhone 上 Safari 打开 http://127.0.0.1:8081/  账号 mt  密码 mt
//   · 点文件夹名字进去，点「上一层」回来
//   · 点文件名直接下载到「文件」App
//   · 每行右边「删除」= 真删（清缓存、清没用的项目就靠它）
//   · 顶部几个胶囊：工作台 / 文稿 / 缓存 / DSH / 全盘，一键跳过去
//
// 没有 FTP、没有局域网共享、没有后台面板 —— 只绑 127.0.0.1，别的设备进不来。

import fs from 'node:fs'
import path from 'node:path'
import { createShare, setCustomRoot, HOME_ROOT } from './lib/server.mjs'

export const name = 'dir-share'

const DSH_HOME = process.env.DSH_HOME || HOME_ROOT
const CONFIG_FILE = process.env.DIR_SHARE_CONFIG || path.join(DSH_HOME, 'dir-share.json')

// 配置版本：7 = 本机自用不弹登录框（authEnabled=false）；6 之前是有账号密码的极简版
const SCHEMA = 7

const DEFAULTS = {
  mode: 'custom',
  rootPath: '',
  davPort: 8081,
  // 只绑回环：手机之外的设备连不上，也没有 FTP 端口
  bindHost: '127.0.0.1',
  absMode: true,
  // 只绑 127.0.0.1，本来就是自己手机上用，不做认证、不弹登录框
  authEnabled: false,
  ftpEnabled: false,
  adminEnabled: false,
  user: 'mt',
  pass: 'mt',
  anonymous: false,
  readOnly: false,
  autoStart: true,
  v: SCHEMA,
}

function loadConfig() {
  let disk = {}
  try { disk = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) } catch {}
  const cfg = { ...DEFAULTS, ...disk }
  if (disk.v !== SCHEMA) {
    // 从旧版（有 FTP / 面板 / 局域网）升上来：一律关掉，只留单页面。
    cfg.bindHost = '127.0.0.1'
    cfg.absMode = true
    cfg.authEnabled = false
    cfg.ftpEnabled = false
    cfg.adminEnabled = false
    cfg.user = cfg.user || DEFAULTS.user
    cfg.pass = cfg.pass || DEFAULTS.pass
    cfg.v = SCHEMA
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

/** 默认挂大肥鱼工作台；不同版本布局略有差别，逐个试。 */
function pickRoot(cfg) {
  const home = process.env.DSH_HOME || HOME_ROOT
  const candidates = [
    cfg.rootPath,
    path.join(home, 'bot', 'workspace'),
    path.join(home, '..', 'workspace'),
    path.join(HOME_ROOT, 'workspace'),
  ].filter((p) => typeof p === 'string' && p)
  for (const p of candidates) {
    try { if (fs.statSync(p).isDirectory()) return path.resolve(p) } catch {}
  }
  return ''
}

export default class DirShare {
  static inject = ['connection']

  constructor(ctx) {
    const cfg = loadConfig()
    if (cfg.mode === 'custom' && !cfg.rootPath) {
      cfg.rootPath = pickRoot(cfg)
      saveConfig(cfg)
    }
    setCustomRoot(cfg.rootPath)
    const share = createShare(cfg)

    // 端口被占（引擎热重启时旧监听还在）就往后挪一位
    const bump = async () => {
      for (let i = 0; i < 60; i++) {
        const errors = await share.start()
        if (errors.length === 0 || !errors.some((e) => e.includes('EADDRINUSE'))) return errors
        await share.stop()
        cfg.davPort = cfg.davPort >= 8099 ? 8081 : cfg.davPort + 1
        share.cfg.davPort = cfg.davPort
      }
      return ['端口连续被占，已放弃']
    }

    ctx.effect(() => {
      if (!cfg.autoStart) return () => {}
      void bump().then((errors) => {
        share.hit(errors.length ? `启动失败：${errors.join(' / ')}` : `文件管理已就绪 127.0.0.1:${cfg.davPort}`)
        saveConfig(cfg)
      })
      return () => { void share.stop() }
    }, 'dir-share: server')

    // 只留一个给机器读的状态口，浏览器打开没有页面（界面的东西都在 8081）
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/dir-share',
      methods: ['GET'],
      fetch: async () => new Response(JSON.stringify({
        running: share.running,
        root: cfg.rootPath,
        user: cfg.user,
        port: cfg.davPort,
        url: `http://${cfg.user}:${cfg.pass}@127.0.0.1:${cfg.davPort}/`,
        log: share.log.slice(0, 10),
      }, null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }),
    }), 'dir-share: status')
  }
}
