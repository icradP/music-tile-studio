"""Install the Windows x64 studio and optional CUDA models into a writable data root.

Run via uv run --no-project --python 3.12. No administrator or Git installation is
required. All source files and weights come from the pinned projects in snapshots.json.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import importlib.metadata
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
SNAPSHOTS = json.loads((HERE / "snapshots.json").read_text(encoding="utf-8"))
STUDIO = "sheetsage-studio"
COMPONENTS = {
    "core": ("core",),
    "media": ("core", "media"),
    "sheet": ("core", "sheet"),
    "yue": ("core", "yue"),
    "all": ("core", "media", "sheet", "yue"),
}
WEIGHTS = {
    "sheet": "sheetsage2/models/sheet",
    "mert": "sheetsage2/models/mert",
    "mot": "yue2/models/mot",
    "vae": "yue2/models/vae",
}


def selected_weights(raw):
    selections = tuple(dict.fromkeys(name.strip() for name in raw.split(",") if name.strip()))
    if set(selections) - WEIGHTS.keys():
        raise argparse.ArgumentTypeError("权重只支持 sheet、mert、mot、vae。")
    return selections


FOLDERS = {"core": STUDIO, "media": STUDIO + "/media", "sheet": "sheetsage2", "yue": "yue2"}
TITLES = {"core": "抄谱屋服务", "media": "音乐素材搜索", "sheet": "SheetSage2 扒谱", "yue": "YuE2 器乐编配"}
PYTHON = {"core": "3.12", "media": "3.12", "sheet": "3.11", "yue": "3.12"}
# The two inference projects require incompatible Torch, NumPy and Transformers versions.
CUDA = "https://download.pytorch.org/whl/cu128/"
TORCH = {
    "sheet": ("torch-2.8.0+cu128-cp311-cp311-win_amd64.whl", 3461420395,
              "34c55443aafd31046a7963b63d30bc3b628ee4a704f826796c865fdfd05bb596"),
    "yue": ("torch-2.10.0+cu128-cp312-cp312-win_amd64.whl", 2867409626,
            "fbde8f6a9ec8c76979a0d14df21c10b9e5cab6f0d106a73ca73e2179bc597cae"),
}
AUDIO = (CUDA + "torchaudio-2.8.0%2Bcu128-cp311-cp311-win_amd64.whl"
         "#sha256=7a1eb6154e05b8056b34c7a41495e09d57f79eb0180eb4e7f3bb2a61845ca8ea")
PINS = {
    "core": ["fastapi==0.167.0", "uvicorn==0.56.0", "python-multipart==0.0.34",
             "pydantic==2.14.4", "numpy==2.5.5", "httpx==0.29.0", "imageio-ffmpeg==0.6.0"],
    "media": ["musicdl==2.14.2", "requests==2.34.2"],
    "sheet": ["torch==2.8.0+cu128", "torchaudio==2.8.0+cu128", "transformers==4.45.2",
              "huggingface-hub==0.36.0", "safetensors==0.5.3", "numpy==1.24.3",
              "scipy==1.13.1", "mir_eval==0.8.2", "pretty_midi==0.2.10",
              "mido==1.3.3", "setuptools==78.1.1"],
    "yue": ["torch==2.10.0+cu128", "transformers==4.57.6", "huggingface-hub==0.36.2",
            "safetensors==0.7.0", "tiktoken==0.12.0", "numpy==2.2.6", "soundfile==0.13.1",
            "accelerate==1.13.0", "setuptools==80.10.2"],
}
MB = 1024 * 1024


def log(text):
    print(text, flush=True)


def sha(path):
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def checked(root, name):
    p = root / name
    if not p.resolve().is_relative_to(root.resolve()):
        raise RuntimeError(f"安装路径超出数据目录，已停止：{name}")
    return p


def existing(path, digest, size=None):
    if not path.exists():
        return False
    if path.is_file() and (size is None or path.stat().st_size == size) and sha(path) == digest:
        return True
    raise RuntimeError(f"已有文件与安装清单不符，未覆盖。请先备份并移走 {path}")


def put(path, data):
    if existing(path, hashlib.sha256(data).hexdigest(), len(data)):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as fp:
        fp.write(data)


def transfer(url, part, size):
    """Resume only if the server confirms the exact byte offset."""
    offset = part.stat().st_size if part.exists() else 0
    headers = {"User-Agent": "MusicTileStudio-Setup/1", "Accept-Encoding": "identity"}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=90) as response:
        if not response.geturl().startswith("https://"):
            raise ValueError("HTTPS 下载被重定向到非安全连接")
        if response.status == 206:
            if response.headers.get("Content-Range") != f"bytes {offset}-{size - 1}/{size}":
                raise ValueError("服务器返回了错误的下载区间")
        elif response.status == 200:
            # Some CDN endpoints ignore Range. Restart this installer-owned partial file only.
            offset = 0
        else:
            raise ValueError("服务器未返回文件")
        if int(response.headers.get("Content-Length", size - offset)) != size - offset:
            raise ValueError("下载长度与清单不符")
        progress = offset * 100 // size
        with part.open("ab" if offset else "wb") as out:
            while data := response.read(MB):
                offset += len(data)
                if offset > size:
                    raise ValueError("下载内容超出预期")
                out.write(data)
                pct = offset * 100 // size
                if size > 16 * MB and pct > progress:
                    progress = pct
                    log(f"下载 {pct}%　{offset // MB} / {size // MB} MiB")
        if offset != size:
            raise ValueError("下载中断")


def download(path, urls, size, digest):
    """A .part file survives cancellation. Never replace a different installed file."""
    if existing(path, digest, size):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    part = checked(path.parent, "." + digest + ".part")
    log(f"下载 {path.name}（{size / MB:.1f} MiB）" if size >= MB else f"下载 {path.name}")
    for attempt in range(4):
        try:
            if part.exists() and part.stat().st_size > size:
                raise RuntimeError(f"缓存大小异常，请移走 {part}")
            if not part.exists() or part.stat().st_size < size:
                transfer(urls[attempt % len(urls)], part, size)
            if size >= MB:
                log(f"校验 {path.name} 的 SHA-256")
            if sha(part) != digest:
                # Retain data for inspection without accepting it as a model or executable.
                part.rename(part.with_name(f"{part.name}.bad-{time.time_ns()}"))
                raise ValueError("文件校验失败")
            if not existing(path, digest, size):
                part.rename(path)
            return
        except (OSError, http.client.HTTPException, ValueError) as exc:
            if isinstance(exc, OSError) and exc.errno in (13, 28):
                raise
            if attempt == 3:
                raise RuntimeError(f"{path.name} 下载或校验失败，检查网络后重试可续传。") from None
            log("连接中断或校验失败，正在重试…")
            time.sleep(2 ** attempt)


def patched(data, patch):
    text = data.decode("utf-8")
    for old, new in patch["hunks"]:
        if text.count(old) != 1:
            raise RuntimeError("YuE2 源码不符合 Windows 补丁版本。")
        text = text.replace(old, new)
    out = text.encode("utf-8")
    if hashlib.sha256(out).hexdigest() != patch["sha256"]:
        raise RuntimeError("YuE2 Windows 补丁校验失败。")
    return out


def snapshot(root, name):
    spec = SNAPSHOTS[name]
    repo, revision = spec["repo"], spec["revision"]
    log(f"检查 {repo} · {revision[:12]}")
    target = checked(root, name)
    for filename, (size, digest) in spec["files"].items():
        file = checked(target, filename)
        url = quote(filename)
        if name == "yue2":
            urls = [f"https://raw.githubusercontent.com/{repo}/{revision}/{url}"]
        else:
            urls = [f"https://huggingface.co/{repo}/resolve/{revision}/{url}"]
            if filename == "model.safetensors":
                # Mirror downloads must match the pinned upstream digest, regardless of branch.
                urls.append(f"https://modelscope.cn/models/{repo}/resolve/master/{url}")
        patch = spec.get("patches", {}).get(filename)
        if patch:
            if existing(file, patch["sha256"]):
                continue
            upstream = checked(root, f".tile-install/upstream/{revision}/{filename}")
            download(upstream, urls, size, digest)
            put(file, patched(upstream.read_bytes(), patch))
        else:
            download(file, urls, size, digest)


def norm(dist):
    return re.sub("[-_.]+", "-", dist).lower()


def installed(env):
    packages = importlib.metadata.distributions(path=[str(env / "Lib/site-packages")])
    return {norm(p.name): p.version for p in packages if p.name}


def has_packages(env, component):
    have = installed(env)
    return all(have.get(norm(k)) == v for k, v in (s.split("==") for s in PINS[component]))


def check(root, component):
    """Read-only, offline check. Large weights are hash-verified at installation time."""
    folder = checked(root, FOLDERS[component])
    venv = checked(folder, ".venv")
    cfg = venv / "pyvenv.cfg"
    if not cfg.is_file() or not re.search(
            rf"(?m)^version(?:_info)?\s*=\s*{re.escape(PYTHON[component])}(?:\.|$)",
            cfg.read_text(encoding="utf-8")):
        return False
    if not (venv / "Scripts/python.exe").is_file() or not has_packages(venv, component):
        return False
    if component == "core":
        return (folder / "app/main.py").is_file() and (venv / "Scripts/ffmpeg.exe").is_file()
    if component == "sheet":
        return (folder / "run_transcribe.py").is_file()
    if component == "yue":
        return installed(venv).get("yue2-infer") == "0.1.6" and check_snapshot(root, "yue2")
    return True


def check_snapshot(root, name):
    spec = SNAPSHOTS[name]
    for filename, (size, digest) in spec["files"].items():
        path = checked(root, name + "/" + filename)
        if not path.is_file():
            return False
        patch = spec.get("patches", {}).get(filename)
        if patch:
            if sha(path) != patch["sha256"]:
                return False
        elif path.stat().st_size != size or (size < 8 * MB and sha(path) != digest):
            # Local Git checkouts may use CRLF for license files. Model data is byte-exact.
            if name != "yue2" or path.stat().st_size > 2 * MB:
                return False
            if hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest() != digest:
                return False
    return True


def command(args, label, root):
    log(label)
    # Keep environment-provided user secrets and signed download URLs out of UI logs.
    env = dict(os.environ, PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1", UV_HTTP_TIMEOUT="150",
               UV_NO_PROGRESS="1", UV_NO_COLOR="1", UV_LINK_MODE="copy")
    try:
        subprocess.run([str(a) for a in args], env=env, cwd=root, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(f"{label}失败（退出码 {exc.returncode}）。请检查网络、可用磁盘空间和安装路径。") from None


def install(root, uv, component):
    folder = checked(root, FOLDERS[component])
    venv = checked(folder, ".venv")
    python = venv / "Scripts/python.exe"
    if not (root / STUDIO / "app/main.py").is_file():
        raise RuntimeError("缺少抄谱屋程序，请先修复应用安装。")
    folder.mkdir(parents=True, exist_ok=True)
    version = PYTHON[component]
    if not python.exists():
        if venv.exists() and any(venv.iterdir()):
            raise RuntimeError(f"已有环境不完整，未覆盖。请先备份并移走 {venv}")
        command([uv, "venv", "--no-project", "--no-config", "--python", version, venv],
                f"创建 Python {version} 环境", root)
    else:
        command([python, "-B", "-I", "-c",
                 f"import sys;sys.exit('.'.join(map(str,sys.version_info[:2]))!={version!r})"],
                f"确认现有 Python {version} 环境", root)
    pip = [uv, "pip", "install", "--no-config", "--python", python]
    if not has_packages(venv, component):
        args = list(PINS[component])
        if component in ("core", "media"):
            args += ["-r", folder / "requirements.txt"]
        else:
            wheel, size, digest = TORCH[component]
            package = checked(root, ".tile-install/" + wheel)
            download(package, [CUDA + quote(wheel)], size, digest)
            args = [package, *[s for s in args if not s.startswith(("torch==", "torchaudio=="))]]
            if component == "sheet":
                args.append(AUDIO)
        command([*pip, *args], "安装" + TITLES[component] + "依赖", root)
    if component == "core":
        dest = venv / "Scripts/ffmpeg.exe"
        if not dest.exists():
            command([python, "-I", "-B", "-c", "import imageio_ffmpeg, shutil, sys;"
                     "shutil.copyfile(imageio_ffmpeg.get_ffmpeg_exe(),sys.argv[1])", dest],
                    "配置 FFmpeg", root)
        command([python, "-I", "-B", "-m", "uvicorn", "--version"], "检查本地服务运行环境", root)
    if component == "media":
        command([python, "-I", "-B", "-c", "from musicdl import musicdl"], "检查素材模块", root)
    if component == "sheet":
        put(folder / "run_transcribe.py", (HERE / "run_transcribe.py").read_bytes())
    if component == "yue":
        snapshot(root, "yue2")
        command([*pip, "--no-deps", "--editable", folder], "安装 YuE2 Windows 推理程序", root)
    if not check(root, component):
        raise RuntimeError(f"{TITLES[component]} 组件检查未通过，请重试安装。")
    log(f"{TITLES[component]} 已安装")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--uv", type=Path, required=True)
    parser.add_argument("--component", choices=COMPONENTS, required=True)
    parser.add_argument("--weights", type=selected_weights, default=(),
                        help="仅下载明确选择的模型权重，可用逗号分隔 sheet、mert、mot、vae。默认不下载任何权重。")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()
    parts = COMPONENTS[args.component]
    if args.check:
        result = True
        for component in parts:
            ready = check(root, component)
            result &= ready
            log(f"{TITLES[component]} {'已安装' if ready else '尚未安装或文件不完整'}")
        for key in args.weights:
            ready = check_snapshot(root, WEIGHTS[key])
            result &= ready
            log(f"{key} 权重{'已安装' if ready else '尚未安装或文件不完整'}")
        return 0 if result else 1
    if sys.platform != "win32" or sys.maxsize < 2**32:
        raise RuntimeError("安装器要求 64 位 Windows 和 64 位 Python。")
    uv = args.uv
    if not uv.is_absolute() and uv.parent == Path("."):
        uv = Path(shutil.which(str(uv)) or uv)
    uv = uv.resolve(strict=True)
    for component in parts:
        log(f"准备 {TITLES[component]}")
        install(root, uv, component)
    for key in args.weights:
        log(f"准备下载所选权重 {key}")
        snapshot(root, WEIGHTS[key])
    if not args.weights:
        log("未选择模型权重，已跳过全部权重下载。")
    log("组件安装完成。")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError) as exc:
        log(f"安装未完成：{exc}")
        sys.exit(1)
