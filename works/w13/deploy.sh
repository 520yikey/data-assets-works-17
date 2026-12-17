#!/usr/bin/env bash
# ============================================================
#  一键部署课堂作业到 GitHub Pages
#  用法：把下面的用户名改成你自己的，然后在仓库目录运行  bash deploy.sh
# ============================================================

# >>> 在这里填入你的 GitHub 用户名 <<<
USERNAME="YOUR_GITHUB_USERNAME"
REPO="classroom-works"

if [ "$USERNAME" = "YOUR_GITHUB_USERNAME" ]; then
  echo "请先编辑本文件，把 USERNAME 改成你的 GitHub 用户名！"
  exit 1
fi

echo "==> GitHub 用户: $USERNAME / 仓库: $REPO"

# 1) 初始化本地仓库
if [ ! -d .git ]; then
  git init
fi
git add .
git commit -m "Deploy classroom works to GitHub Pages" || echo "（无新改动，跳过提交）"
git branch -M main

# 2) 创建远端仓库（需要 gh CLI；若未安装会自动跳过，改用手动方式）
if command -v gh >/dev/null 2>&1; then
  echo "==> 检测到 gh CLI，尝试自动创建远端仓库"
  gh repo create "$REPO" --public --source=. --remote=origin --push 2>/dev/null \
    || echo "==> 仓库可能已存在或未登录 gh，改用已配置的 origin"
else
  echo "==> 未检测到 gh CLI，使用 HTTPS 远端"
  if ! git remote get-url origin >/dev/null 2>&1; then
    git remote add origin "https://github.com/$USERNAME/$REPO.git"
  fi
fi

# 3) 推送（会弹出 GitHub 登录/ Token 验证）
echo "==> 推送到 GitHub（如提示登录，请输入用户名 + Personal Access Token）"
git push -u origin main

# 4) 尝试用 gh 开启 Pages（旧接口，若失败请按 README 手动在网页开启）
if command -v gh >/dev/null 2>&1; then
  gh api -X POST "repos/$USERNAME/$REPO/pages" \
    -f 'source[branch]=main' -f 'source[path]=/' 2>/dev/null \
    && echo "==> 已通过 API 开启 Pages" \
    || echo "==> 请到 仓库 Settings → Pages 手动开启（Branch: main / root）"
fi

echo ""
echo "============================================================"
echo "完成！等待 1-2 分钟后访问："
echo "  https://$USERNAME.github.io/$REPO/"
echo "============================================================"
