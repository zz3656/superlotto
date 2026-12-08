#!/usr/bin/env python3
"""把 dockerhub-readme.md 同步到 Docker Hub 仓库的简介页。

Docker Hub 不会自动从 GitHub 拉 README，只能通过 API 推。
用法（CI 里由 workflow 调用，也可本地手动跑）：

    DOCKERHUB_USERNAME=xxx DOCKERHUB_TOKEN=dckr_pat_xxx \
        python3 scripts/sync-dockerhub.py

    python3 scripts/sync-dockerhub.py --dry-run   # 只打印，不发请求

需要的环境变量：
    DOCKERHUB_USERNAME  Docker Hub 用户名
    DOCKERHUB_TOKEN     Personal Access Token（需要 Read & Write）
可选：
    DOCKERHUB_REPO      仓库名，默认 superlotto
    README_FILE         正文文件，默认 dockerhub-readme.md
    SHORT_DESC          一句话简介（超过 100 字节会被截断）
"""

import json
import os
import sys
import urllib.error
import urllib.request

LOGIN_URL = "https://hub.docker.com/v2/users/login/"


def fail(message):
    print(f"❌ {message}")
    return 1


def main():
    dry_run = "--dry-run" in sys.argv
    user = os.environ.get("DOCKERHUB_USERNAME", "").strip()
    token = os.environ.get("DOCKERHUB_TOKEN", "").strip()
    repo = os.environ.get("DOCKERHUB_REPO", "superlotto").strip()
    readme_file = os.environ.get("README_FILE", "dockerhub-readme.md")
    short_desc = os.environ.get("SHORT_DESC", "").strip()

    if not os.path.exists(readme_file):
        return fail(f"找不到 {readme_file}")
    full_description = open(readme_file, encoding="utf-8").read()

    # Docker Hub 的 description 上限是 100 字节，中文按 UTF-8 算 3 字节
    short_desc = short_desc.encode("utf-8")[:100].decode("utf-8", errors="ignore")

    payload = {
        "full_description": full_description,
        "description": short_desc,
        "short_description": short_desc,
    }
    target = f"https://hub.docker.com/v2/repositories/{user}/{repo}/"

    print(f"仓库    : {target}")
    print(f"正文    : {readme_file}（{len(full_description)} 字符）")
    print(f"简介    : {short_desc}（{len(short_desc.encode('utf-8'))} 字节）")

    if dry_run:
        print("🔍 dry-run：不发请求")
        return 0

    if not user or not token:
        print("⚠️ 缺少 DOCKERHUB_USERNAME / DOCKERHUB_TOKEN，跳过同步")
        return 0

    login_body = json.dumps({"username": user, "password": token}).encode("utf-8")
    login_req = urllib.request.Request(
        LOGIN_URL,
        data=login_body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(login_req, timeout=30) as resp:
            jwt = json.loads(resp.read().decode("utf-8"))["token"]
    except urllib.error.HTTPError as err:
        return fail(f"登录失败 (HTTP {err.code}): {err.read().decode()[:300]}")
    except Exception as err:  # noqa: BLE001
        return fail(f"登录异常: {err}")

    patch_req = urllib.request.Request(
        target,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Authorization": f"JWT {jwt}", "Content-Type": "application/json"},
        method="PATCH",
    )
    try:
        with urllib.request.urlopen(patch_req, timeout=30) as resp:
            if resp.getcode() in (200, 201):
                print(f"✅ 已更新 https://hub.docker.com/r/{user}/{repo}")
                return 0
            return fail(f"意外状态码 {resp.getcode()}")
    except urllib.error.HTTPError as err:
        body = err.read().decode()[:300]
        # 简介属于「仓库元数据」，Docker Hub 把它放在和 Delete 同一权限档；
        # Read & Write 的 token 能推镜像，但改简介会 403 insufficient scope。
        # 这不是构建失败，只提示、不让流水线变红。
        if err.code == 403 and "insufficient scope" in body:
            print("⚠️ 跳过简介同步：token 权限不足")
            print("   Docker Hub 把仓库简介归到「Read, Write, & Delete」权限档，")
            print("   当前 token 只有 Read & Write（推镜像够用，改简介不够）。")
            print("   去 https://app.docker.com/settings/personal-access-tokens 新建一个")
            print("   带 Read, Write, & Delete 的 token，覆盖 DOCKERHUB_TOKEN 即可。")
            return 0
        return fail(f"更新失败 (HTTP {err.code}): {body}")
    except Exception as err:  # noqa: BLE001
        return fail(f"更新异常: {err}")


if __name__ == "__main__":
    sys.exit(main())
