# dsh-dir-share · 大肥鱼（Fish Pocket）目录共享

把大肥鱼引擎沙盒里的目录，用 **FTP + WebDAV** 挂出来，手机文件管理器、电脑资源管理器、访达都能直接读写。
自带一个**后台面板**（只绑 `127.0.0.1`），换目录、改账号密码、启停都在面板里点，不用碰配置文件。

纯 Node，零第三方依赖。移植自 [`xqe-bkflda/dshgo-dir-share`](https://github.com/xqe-bkflda/dshgo-dir-share)（dsh-Go 版）。

---

## 一、记住这几样（默认值）

| 东西 | 值 |
|---|---|
| 账号 | `mt` |
| 密码 | `mt` |
| 后台面板 | `http://127.0.0.1:8090` |
| FTP（本机） | `127.0.0.1` 端口 `2121` |
| WebDAV（本机） | `127.0.0.1` 端口 `8081` |
| 默认共享目录 | `$DSH_HOME/bot/workspace`（大肥鱼工作台） |

端口被占会自动 +1（FTP 2121–2199、WebDAV 8081–8099、面板 8090+），**以面板和说明文件里显示的为准**。

> 忘了也不怕：插件会在当前共享目录里写一份 `目录共享-使用说明.txt`，账号、密码、面板地址、局域网地址全在里面。

---

## 二、装

大肥鱼 → **探索 → 插件 → 安装**，来源选：

- **压缩包**：选插件 zip（推荐）
- **Git 仓库**：填本仓库地址 `https://github.com/lollipop7/dir-share-fp`
- **自定义 / URL**：只接受 npm tarball（`.tgz`），**不要填 zip 链接**，否则 pnpm 会报 `ERR_PNPM_TARBALL_EXTRACT` 卡住

装完回插件页确认状态是「已启用」。

---

## 三、用

### 1. 后台面板

iPhone 用 Safari 打开 `http://127.0.0.1:8090`：

- **状态 / 根目录 / FTP / WebDAV / 账号密码** 一眼看清
- **挂载目录**：从 `/` 一层层点进去（`进入` / `上一层`），到目标目录点「**挂到当前目录**」，立刻生效
- **启动 / 停止**、**切只读/可写**
- **改账号密码**：保存后客户端重登一次
- **切目录模式**：自定义 / **快捷方式导航** / 容器根 `/` / 工作区+文稿 / 文稿 / `.dsh` 配置
- **局域网直连**：列出本机 WiFi IP 的带密码直连地址，一键复制

面板只绑 `127.0.0.1`，**只有这台 iPhone 能打开**，同 WiFi 的其他设备打不开（安全）。

### 2. 本机 App 连

```
WebDAV  http://mt:mt@127.0.0.1:8081/     ← Safari 直接打开能看文件
FTP     ftp://mt:mt@127.0.0.1:2121/
```

### 3. 同一 WiFi 的电脑 / 平板连（局域网）

先看面板里「局域网直连」给的地址，形如：

```
FTP     ftp://mt:mt@192.168.1.50:2121
WebDAV  http://mt:mt@192.168.1.50:8081
```

- Windows：资源管理器 →「映射网络驱动器」→ 填 WebDAV 地址
- Mac：访达 →「前往 → 连接服务器」→ 填 WebDAV 地址
- 连不上：**iPhone 设置 → 大肥鱼 → 本地网络 → 打开开关**（iOS 14+ 要这个权限）

### 4. 快捷方式导航（根目录下摆一排「门」）

面板「切目录模式」→「**快捷方式导航**」，连上去的根目录里就直接多出几个入口：

```
工作台/         → $DSH_HOME/bot/workspace
文稿/           → Documents
DSH 配置/       → $DSH_HOME
App 容器根/     → /
```

点进去就是真实目录，**能正常读写**，不用为了看另一个目录来回改挂载。想增减入口就改 `dir-share.json` 里的 `links`：

```json
"links": [{ "name": "工作台", "path": "/…/bot/workspace" }]
```

（留空会自动按「工作台 / 文稿 / DSH 配置 / App 容器根」生成，只保留真实存在的。）

### 5. 用哪个 App 连

iPhone 自带「文件」**不支持** FTP/WebDAV，要装：**FE File Explorer / Documents / Owlfiles**，新建 FTP 连接后填地址、端口、账号、密码。

---

## 四、常见问题

| 现象 | 原因 / 处理 |
|---|---|
| 能连上但目录是空的 | 默认根是 `data/workspace`（空目录）；去面板「挂载目录」点进真正的工作台目录再「挂到当前目录」 |
| 端口不是 2121 / 8081 | 被占了，自动 +1，看面板或说明文件里的真实数字 |
| 面板打不开 | 8090 被占，面板会顺延到 8091…；真值写在说明文件里 |
| 局域网连不上 | 检查「设置 → 大肥鱼 → 本地网络」是否打开；确认两边在同一 WiFi；不要用蜂窝那张卡的地址 |
| 忘了密码 | 面板「改账号密码」能看能改，或看说明文件第一段 |
| 想恢复默认 | 删掉 `$DSH_HOME/dir-share.json`，重启引擎 |

---

## 五、配置

配置文件：`$DSH_HOME/dir-share.json`

```json
{
  "mode": "custom",
  "rootPath": "/…/bot/workspace",
  "links": [],
  "ftpPort": 2121,
  "davPort": 8081,
  "adminPort": 8090,
  "adminEnabled": true,
  "user": "mt",
  "pass": "mt",
  "anonymous": false,
  "readOnly": false,
  "autoStart": true,
  "v": 5
}
```

`mode` 取值：`custom`（用 `rootPath`）/ `links`（快捷方式导航，用 `links` 数组）/ `fsroot`（容器根 `/`）/ `both`（工作区+文稿）/ `workspace` / `documents` / `root`（`.dsh` 配置）。

旧版本配置会自动迁移（账号密码、模式、自定义根目录都会补上默认值）。

---

## 六、原理

- 插件是 cordis 插件包：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，`insert` 一条 `dsh-dir-share`
- 注入 `connection`，用 `ctx.connection.fetch.register` 注册引擎路由 `/api/dir-share`（引擎路由要 App 自身令牌，**浏览器直连会 401**，所以画面走独立面板）
- FTP 是纯 Node 自实现（主动/被动、LIST/MLSD/RETR/STOR/DELE/RNFR…），WebDAV 用 `http` 模块实现 PROPFIND/GET/PUT/MKCOL/MOVE/DELETE/LOCK
- 两套服务都 `listen(port, '0.0.0.0')`，所以本机和局域网都能连；面板 `listen(port, '127.0.0.1')`
- 局域网地址来自 `os.networkInterfaces()`，已排除蜂窝/隧道/APIPA（`169.254.x`），`en0` 优先
- 路径根由 `mode` 决定，`custom` 用 `rootPath`，`links` 用 `links` 数组（每项一个中文入口），切换时改写 `cfg` 并 `setCustomRoot` / `setLinks`

## 许可

MIT
