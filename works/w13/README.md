# 课堂作业作品集 · GitHub Pages

把过往所有**带网址的课堂作业 / 网页作品**统一部署到 GitHub Pages。静态站点，无需构建。

> 作者：胡云亮 · 海口经济学院 城乡规划 2024 级

---

## 一、仓库内容

共 **8 项**网页作业，每项在 `works/` 下独立成目录，避免 `index.html` 命名冲突：

| # | 目录 | 作业 | 原始链接 |
|---|------|------|----------|
| 01 | `works/portfolio/` | 个人作品集（含 demo 视频与图片资源） | [原网址](https://www.workbuddy.cn/space/d/l6iP3YHbr3xh4ii1VqmvuP) |
| 02 | `works/hkcampus-sandbox/` | 海口经济学院三维校园沙盘 | [原网址](https://www.workbuddy.cn/space/d/hBNR5zBEgOX47vWOThW55T) |
| 03 | `works/pastoral-sandbox/` | 田园牧歌 · 卡通三维沙盘 | [原网址](https://www.workbuddy.cn/space/d/LJNLb7DyQRubaytEJmjkt0) |
| 04 | `works/campus-3d-cases/` | 三维大场景与校园案例调研 | [原网址](https://www.workbuddy.cn/space/d/gWH5UHErePLViOCNC4EXFa) |
| 05 | `works/opensource-3d-list/` | 大场景三维开源清单 | [原网址](https://www.workbuddy.cn/space/d/cK4zKZdX8YsjYm7BQWgI4G) |
| 06 | `works/nanyang-survey-tool/` | 南阳街调研数据配置工具 | [原网址](https://www.workbuddy.cn/space/d/kCrNIxDloRmRqgiVXHSSb6) |
| 07 | `works/hand-ninja/` | 手势忍者 · 体感游戏（MediaPipe） | [原网址](https://www.workbuddy.cn/space/d/GGqoBlJRJVNzgKqWTY9AkW) |
| 08 | `works/gecko-pet/` | 睫角守宫桌宠打卡 | [原网址](https://www.workbuddy.cn/space/d/qbTslnzIWvdyAdr4bc1w1V) |

根目录 `index.html` 是**导航首页**，自动串起上面所有作业。

已做的兼容性处理：
- 移除了各页面引用 WorkBuddy 平台的 `/page/page_comm/inject.js`（在 GitHub Pages 会 404，无实际功能）。
- 修正了作品集演示视频 `作品集演示_60s.mp4` 的文件名乱码，保证 demo 页灯箱可播放。
- 添加 `.nojekyll`，避免下划线目录被 Jekyll 跳过。

---

## 二、部署步骤（你在本地执行）

前置条件：本机装有 Git，且有 GitHub 账号。

### 方式 A：一键脚本（推荐）

1. 用文本编辑器打开 `deploy.sh`，把第一行的 `YOUR_GITHUB_USERNAME` 改成你的 GitHub 用户名。
2. 把本仓库整个 `classroom-portfolio` 文件夹复制到本地任意位置。
3. 在该文件夹打开终端（Git Bash），运行：

```bash
bash deploy.sh
```

脚本会自动：初始化仓库 → 提交 → 创建远端仓库 → 推送 → 开启 GitHub Pages。

### 方式 B：手动命令

在仓库目录依次执行（把 `<用户名>` 换成你的 GitHub 用户名）：

```bash
git init
git add .
git commit -m "Deploy classroom works to GitHub Pages"
git branch -M main
git remote add origin https://github.com/<用户名>/classroom-works.git
git push -u origin main
```

推送前先在 GitHub 网页上新建仓库 `classroom-works`（**不要**勾选初始化 README）。

推送成功后：进入仓库 **Settings → Pages**，Source 选 `Deploy from a branch`，Branch 选 `main` / `/ (root)`，保存。

---

## 三、部署后的访问链接

把 `<用户名>` 换成你的 GitHub 用户名（ Pages 生效通常需 1–2 分钟）：

- **首页**：`https://<用户名>.github.io/classroom-works/`
- 01 个人作品集：`https://<用户名>.github.io/classroom-works/works/portfolio/`
- 02 校园三维沙盘：`https://<用户名>.github.io/classroom-works/works/hkcampus-sandbox/`
- 03 田园牧歌沙盘：`https://<用户名>.github.io/classroom-works/works/pastoral-sandbox/`
- 04 三维案例调研：`https://<用户名>.github.io/classroom-works/works/campus-3d-cases/`
- 05 开源清单：`https://<用户名>.github.io/classroom-works/works/opensource-3d-list/`
- 06 南阳街调研工具：`https://<用户名>.github.io/classroom-works/works/nanyang-survey-tool/`
- 07 手势忍者：`https://<用户名>.github.io/classroom-works/works/hand-ninja/`
- 08 桌宠打卡：`https://<用户名>.github.io/classroom-works/works/gecko-pet/`

---

## 四、一点提醒

**体感游戏摄像头权限**：`works/hand-ninja/` 调用摄像头，GitHub Pages 是 HTTPS，满足浏览器安全上下文要求，授权后即可用；无摄像头可用鼠标试玩。
