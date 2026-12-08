# 把 Local Link 上传到 GitHub（详细步骤）

> 这份文档写给第一次往 GitHub 放代码的人。全程照着做即可，**每一步都给了验证方法**，出错时看「常见报错」那一节。
>
> 本文假设你已经把项目放在某个文件夹里（下面统一叫「项目文件夹」，里面应该能看到 `package.json`、`main.js`、`README.md` 等文件）。

---

## 目录

1. [先搞清楚：什么东西该上传，什么不该上传](#一先搞清楚什么东西该上传什么不该上传)
2. [准备工作：安装 Git 并确认身份](#二准备工作安装-git-并确认身份)
3. [第一次上传（完整流程）](#三第一次上传完整流程)
4. [上传之后：怎么更新代码](#四上传之后怎么更新代码)
5. [发版：把 exe 作为 Release 附件](#五发版把-exe-作为-release-附件)
6. [换电脑 / 本地删干净后重新拉取](#六换电脑--本地删干净后重新拉取)
7. [常见报错怎么解决](#七常见报错怎么解决)
8. [用 GitHub 网页上传（不用命令行）](#八用-github-网页上传不用命令行)

---

## 一、先搞清楚：什么东西该上传，什么不该上传

GitHub 仓库**只放源代码和文档**，不放编译产物和依赖。理由：仓库会变得巨大（几百 MB），而且别人克隆下来也没法用。

| 内容 | 上传？ | 原因 |
|------|--------|------|
| `main.js` `preload.js` `server.js` `desktop-ui.js` | ✅ 传 | 源代码 |
| `lib/` `desktop-ui.html` `upload-ui.html` | ✅ 传 | 源代码 |
| `package.json` `package-lock.json` | ✅ 传 | 依赖清单，别人靠它装出一模一样的环境 |
| `README.md` `USAGE.md` `CHANGELOG.md` `LICENSE` 等 | ✅ 传 | 文档 |
| `build/icon.ico` `build/icon.png` `build/icon-src.jpg` | ✅ 传 | 图标很小（约 130KB），打包时要用 |
| `docs/screenshots/` | ✅ 传 | README 里引用了这些截图 |
| `scripts/` | ✅ 传 | 打包与开发辅助脚本 |
| `node_modules/` | ❌ **不传** | 几百 MB，`npm install` 就能重新装出来 |
| `dist/` | ❌ **不传** | 打包产物（exe），用 GitHub Releases 分发 |
| `shared/` `LocalLink-shared/` | ❌ **不传** | 你上传收到的私人文件 |
| `%APPDATA%\Local Link\config.json` | ❌ **不传** | 在系统目录里，本来就不在项目内；且含访问码 |

**这些「不传」的规则已经写在项目根目录的 `.gitignore` 文件里了**，Git 会自动跳过它们。你不需要手动删。

> 打开 `.gitignore` 看一眼，确认里面有 `node_modules/`、`dist/`、`shared/` 这几行。有就对了。

---

## 二、准备工作：安装 Git 并确认身份

### 1. 装 Git（已装可跳过）

下载 <https://git-scm.com/download/win> 安装，一路「下一步」即可。

验证：

```powershell
git --version
```

能打印出 `git version 2.xx.x.windows.1` 即成功。

### 2. 设置提交者身份

Git 每次提交都会记录「是谁提交的」。只需设置一次：

```powershell
git config --global user.name "你的名字或GitHub用户名"
git config --global user.email "你的GitHub注册邮箱"
```

验证：

```powershell
git config --global user.name
git config --global user.email
```

> 邮箱建议用 GitHub 账号绑定的那个，这样提交记录会关联到你的头像。
> 如果不想公开真实邮箱，可以用 GitHub 提供的 `xxxxx@users.noreply.github.com` 地址（在 GitHub 的 Settings → Emails 里可以看到）。

### 3. 在 GitHub 上先建好空仓库

浏览器打开 <https://github.com/new>：

| 字段 | 填什么 |
|------|--------|
| **Repository name** | `local-link` |
| **Description** | `Share files between your phone and computer over the local network`（可留空） |
| **Public / Private** | 想开源选 **Public**，只想自己用选 **Private** |
| **Add a README file** | ⚠️ **不要勾** |
| **Add .gitignore** | ⚠️ **选 None** |
| **Choose a license** | ⚠️ **选 None** |

> **重要**：这三个「⚠️」一定要按上面选。因为你本地已经有 README、.gitignore、LICENSE 了，
> 如果网页上也生成一份，两边内容不一致，第一次推送就会冲突（报 `rejected`）。

点 **Create repository**，成功后会看到一个空仓库页面，上面写着 `git remote add origin ...` 之类的提示 —— 先别管它，往下看。

---

## 三、第一次上传（完整流程）

### 步骤 0：记住两条命令的作用

- `git add` = 把改动放进「待提交区」
- `git commit` = 在本地拍一张快照
- `git push` = 把快照传到 GitHub

**前两步只影响本地，第三步才联网。** 出错不会破坏你的代码。

### 步骤 1：进入项目文件夹

```powershell
cd 你的项目文件夹路径
```

如何确认进对了？执行 `dir`，应该能看到 `package.json`、`main.js`、`README.md`。

### 步骤 2：初始化仓库（只需第一次）

```powershell
git init
```

输出 `Initialized empty Git repository in .../.git/` 即成功。

> 这一步会在当前文件夹里创建一个隐藏的 `.git` 目录，所有版本历史都存里面。
> **不要删它**，删了就等于丢掉了全部提交历史。

### 步骤 3：设置主分支名为 main

```powershell
git branch -M main
```

（GitHub 现在默认用 `main`。老版本 Git 默认叫 `master`，这一步把它改名对齐，避免后面推送时分支对不上。）

### 步骤 4：看看 Git 打算提交哪些文件

```powershell
git add -A
git status
```

**这一步必须检查！** `git status` 会列出所有「已暂存」的文件（绿色，`new file:` 开头）。

对照检查：

- ✅ 应该看到：`package.json`、`main.js`、`lib/share-server.js`、`README.md`、`.gitignore`…
- ❌ **绝对不应该看到**：`node_modules/...`、`dist/...`、`shared/...`

如果看到了不该有的（比如 `node_modules` 里面几千个文件），说明 `.gitignore` 没生效。先执行：

```powershell
git rm -r --cached node_modules
git rm -r --cached dist
```

再重新 `git add -A` 检查。

**检查文件数量**：

```powershell
(git status --short | Measure-Object).Count
```

正常应该是 **30 多个**（当前版本恰好 33 个文件，约 2.8 MB）。如果是几千个，一定是有大目录被误加进来了，回到上一步排查。

### 步骤 5：提交

```powershell
git commit -m "feat: initial commit — Local Link v1.0.0"
```

> `-m` 后面是提交说明。以后每次提交都写一句人话，比如 `fix: 修复手机端登录页空白`。

成功的标志是输出里有 `N files changed, M insertions(+)`。

> **如果报 `fatal: unable to auto-detect email address`** —— 说明第二步的身份没设置好，回去重做。

### 步骤 6：关联到 GitHub 仓库

把下面命令里的 `你的用户名` 换成你 GitHub 的用户名：

```powershell
git remote add origin https://github.com/你的用户名/local-link.git
```

验证关联成功：

```powershell
git remote -v
```

应该打印两行（fetch 和 push），地址都是你刚填的那个。

### 步骤 7：推送上去

```powershell
git push -u origin main
```

- `-u` 的作用是记住「以后 `git push` 默认推到 origin/main」，只需加这一次。

**这时可能弹窗要求登录**，见下面「认证方式」。

#### 认证方式（三选一，推荐第 1 种）

**方式 1：浏览器授权（最简单）**

现在 Git for Windows 自带 `Git Credential Manager`，第一次 `git push` 会自动弹出浏览器窗口，点「Authorize」授权即可。之后会记住，不用重复登录。

**方式 2：用 Personal Access Token（PAT）**

如果你在命令行里被要求输入密码，注意 **GitHub 早就不支持用账号密码了**，必须用 Token：

1. 打开 <https://github.com/settings/tokens>
2. **Generate new token** → **Generate new token (classic)**
3. Note 随便填（如 `local-link-push`），Expiration 选 `90 days` 或 `No expiration`
4. **Scopes 勾选 `repo`**（这一项就够了）
5. 拉到底点 **Generate token**
6. ⚠️ **立刻复制那串 `ghp_xxxxx` 开头的字符** —— 页面关掉后**再也看不到**了
7. 回到命令行，`Username` 填 GitHub 用户名，`Password` **粘贴那串 Token**（不是你的账号密码）

**方式 3：SSH 密钥（一次配置永久免密，但步骤多）**

```powershell
ssh-keygen -t ed25519 -C "你的邮箱"
# 一路回车（密码可以直接回车留空）
Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub | Set-Clipboard
```

然后浏览器打开 <https://github.com/settings/keys> → **New SSH key** → 粘贴 → Add。
最后把远程地址换成 SSH 形式：

```powershell
git remote set-url origin git@github.com:你的用户名/local-link.git
git push -u origin main
```

### 步骤 8：验证上传成功

推送成功会输出类似：

```
Enumerating objects: 35, done.
Writing objects: 100% (35/35), 1.2 MiB | 3.4 MiB/s, done.
To https://github.com/你的用户名/local-link.git
 * [new branch]      main -> main
```

**最终验证**：浏览器打开 `https://github.com/你的用户名/local-link`，应该能看到：

- ✅ 页面自动渲染出 README（有标题栏、图标、截图表格）
- ✅ 文件列表里能看到 `main.js`、`lib/`、`package.json`
- ✅ **看不到** `node_modules`
- ✅ 右侧有 About 描述、MIT license 标识、语言统计显示 JavaScript / HTML / CSS

看到这些就算全部成功。

---

## 四、上传之后：怎么更新代码

以后你改了代码，想同步到 GitHub，就三条命令：

```powershell
git add -A
git commit -m "改了什么就写什么"
git push
```

如果只改了某几个文件，也可以精确提交：

```powershell
git add main.js desktop-ui.js
git commit -m "fix: 调整桌面端布局"
git push
```

**做任何修改前，先看看当前状态**（好习惯）：

```powershell
git status
```

**看历史提交记录**：

```powershell
git log --oneline -10
```

### 改错了想撤销？

| 场景 | 命令 |
|------|------|
| 改乱了某个文件，想恢复成上次提交的样子 | `git checkout -- 文件名` |
| 已经 `git add` 了但还没 commit，想全部撤出暂存区 | `git reset` |
| 已经 commit 了但还没 push，想撤销这次提交（保留改动） | `git reset --soft HEAD~1` |
| 已经 push 了（危险，别人可能已经拉了） | 别硬来，改用 `git revert HEAD` 生成一个「反向提交」 |

---

## 五、发版：把 exe 作为 Release 附件

**exe 不进仓库**，但要给人下载怎么办？用 **Releases** 功能。这样既能分发，又不占用仓库体积。

### 方式 A：网页上传（推荐，最简单）

1. 浏览器打开你的仓库 → 右侧 **Releases** → **Create a new release**
2. **Choose a tag** 输入 `v1.0.0` → 点 **Create new tag on publish**
3. **Release title** 填 `Local Link v1.0.0`
4. **Describe this release** 里写更新说明（可以把 CHANGELOG 那段复制过来）
5. 找到 **Attach binaries**，把这两个文件拖进去：
   - `dist\Local Link Setup 1.0.0.exe`（安装版）
   - `dist\Local-Link-1.0.0-portable.exe`（便携版）
6. 点 **Publish release**

单个附件上限 2GB，这两个文件各约 75MB，没问题。

### 方式 B：命令行（前提是装了 GitHub CLI）

```powershell
gh release create v1.0.0 "dist\Local Link Setup 1.0.0.exe" "dist\Local-Link-1.0.0-portable.exe" --title "Local Link v1.0.0" --notes "首个正式版本"
```

> 检查是否装了：`gh --version`。没装的话去 <https://cli.github.com/> 下载。

### 别人怎么下载？

进 Releases 页面 → 点对应版本的 exe —— 这就是一个直链，可以随便发给别人。

---

## 六、换电脑 / 本地删干净后重新拉取

用户最关心的部分：**代码已经在 GitHub 上了，本地可以放心删。**

### 删除前确认三件事

1. **确认推送成功了**：浏览器打开仓库，能看到所有文件。**没确认之前不要删。**
2. **备份共享目录里的文件**：`shared\`（或 `LocalLink-shared\`、`Documents\Local Link`）里是你上传收到的**真实文件**，这些**不在** GitHub 上，删了就没了。
3. **备份配置文件**（可选）：`%APPDATA%\Local Link\config.json` 里有你的端口、访问码、语言设置。想保留就复制一份。

### 恢复的完整流程

```powershell
# 1. 克隆到新位置
git clone https://github.com/你的用户名/local-link.git
cd local-link

# 2. 装依赖（node_modules 不在仓库里，必须重新装）
npm install

# 3. 运行
npm run electron      # 桌面版
# 或者
npm start             # 命令行版
```

就这三步。`npm install` 会根据 `package-lock.json` 装出**完全一致**的依赖版本。

### 只想更新已有的本地副本

```powershell
cd local-link
git pull
npm install          # 如果 package.json 变了才需要
```

> 你的 `shared/` 目录因为被 `.gitignore` 忽略了，`git pull` **不会**动它里面的文件。

### 另一个用途：在第二台电脑上同时开发

在另一台电脑上 `git clone` 下来，改完 `git push`；回到这台电脑 `git pull` 同步。**不要两台同时改同一个文件**，冲突了虽然能解但很烦。

---

## 七、常见报错怎么解决

### `fatal: not a git repository`

当前目录不是仓库，或者 `cd` 错了目录。执行 `git init`，或检查路径。

### `fatal: remote origin already exists`

已经加过 `origin` 了，直接改地址：

```powershell
git remote set-url origin https://github.com/你的用户名/local-link.git
```

### `error: failed to push some refs ... rejected`

远程仓库有你本地没有的提交（最常见原因：建仓库时勾了「Add a README」，或者网页上改过文件）。

先拉取合并，再推送：

```powershell
git pull --rebase origin main
git push -u origin main
```

如果 `git pull` 报 `refusing to merge unrelated histories`（两边历史完全无关）：

```powershell
git pull --rebase origin main --allow-unrelated-histories
git push -u origin main
```

> **想彻底避免这个报错**：建仓库时按第二节说的，README / .gitignore / license 全部选 None。

### `Authentication failed` / `Support for password authentication was removed`

GitHub 不支持密码了。改 Token 认证（见第三节「方式 2」）。如果存了错的凭据，清掉它：

```powershell
cmdkey /delete:git:https://github.com
```

然后重新 `git push`，会让你重新输入。

### `src refspec main does not match any`

你还没有任何提交，或者分支名不是 `main`：

```powershell
git branch -M main    # 先确认分支名
git add -A
git commit -m "init"
git push -u origin main
```

### 推送卡住 / 超时（网络问题）

GitHub 在国内有时很慢。方案：

```powershell
# 加大缓冲区、改用 HTTP/2
git config --global http.postBuffer 524288000
git config --global http.version HTTP/2
```

还不行就用代理（把端口换成你自己的）：

```powershell
git config --global http.proxy http://127.0.0.1:7890
git config --global https.proxy http://127.0.0.1:7890
# 用完想取消：
git config --global --unset http.proxy
git config --global --unset https.proxy
```

> **反过来的坑：全局配了代理，但代理软件没开。**
> 典型报错：
> - `Failed to connect to github.com port 443 via 127.0.0.1 after 2051 ms: Could not connect to server`
> - `schannel: failed to receive handshake, SSL/TLS connection failed`
>
> 这时 git 会一直往那个不存在的本地端口发请求。先确认端口有没有在监听：
>
> ```powershell
> Get-NetTCPConnection -State Listen -LocalPort 7897   # 换成你的端口
> ```
>
> 没输出就说明代理没运行。两个选择：要么把代理软件打开，要么让 git 这一次不走代理：
>
> ```powershell
> git -c http.proxy= -c https.proxy= push -u origin main
> ```
>
> 想永久去掉就执行前面那两条 `--unset`。检查当前配了什么、配在哪一层：
>
> ```powershell
> git config --show-origin --get-all http.proxy
> ```

### 不小心把 `node_modules` 传上去了

仓库会变得巨大且推送很慢。补救：

```powershell
git rm -r --cached node_modules
git commit -m "chore: 移除误提交的 node_modules"
git push
```

注意：这只从「后续版本」里删掉。历史里仍然存在。如果还没别人克隆、想彻底清理，需要重写历史（`git filter-repo` 工具），**新手不建议折腾**——很多时候直接删掉仓库重建更省事。

### 中文文件名显示成 `\345\220\257...`

这是 Git 默认会把非 ASCII 文件名转义显示，不影响实际文件。想正常显示：

```powershell
git config --global core.quotepath false
```

### 中文内容变成乱码

确认文件本身是 **UTF-8** 编码、且**不要带 BOM**。可以在 VS Code 右下角看编码并转换。

---

## 八、用 GitHub 网页上传（不用命令行）

如果你完全不想碰命令行，也可以纯网页操作。**但有两个限制**：

- 网页上传**不会保留 Git 历史**（每次都是一次提交）
- **单次最多 100 个文件，单文件最大 25MB**（超过就要用命令行或 Releases）

流程：

1. 浏览器打开你的仓库 → **Add file** → **Upload files**
2. 把项目文件夹（**排除** `node_modules`、`dist`、`shared`）里的文件拖进去
3. 浏览器不支持拖文件夹的话，先压缩成 zip 上传，再在网页里解压（GitHub 不支持解压，得本地解开后逐个拖）
4. 底部 Commit changes 填说明 → **Commit changes**

> 因为本项目只有 33 个文件、总共约 2.8 MB，网页上传是可行的。但如果以后要频繁更新，还是建议用命令行。

---

## 附：整个流程的「一张纸速查」

```powershell
# —— 第一次 ——
cd 你的项目文件夹
git init
git branch -M main
git config --global user.name  "你的名字"
git config --global user.email "你的邮箱"
git add -A
git status                       # ← 必须检查：不能有 node_modules / dist / shared
git commit -m "feat: initial commit — Local Link v1.0.0"
git remote add origin https://github.com/你的用户名/local-link.git
git push -u origin main

# —— 以后每次更新 ——
git add -A
git commit -m "改了什么"
git push

# —— 删干净后恢复 ——
git clone https://github.com/你的用户名/local-link.git
cd local-link
npm install
npm run electron
```

---

## 相关文档

- [README.md](./README.md) —— 项目介绍
- [USAGE.md](./USAGE.md) —— 完整使用说明
- [CHANGELOG.md](./CHANGELOG.md) —— 变更记录
- [SECURITY.md](./SECURITY.md) —— 安全说明
- [PRIVACY.md](./PRIVACY.md) —— 隐私说明
