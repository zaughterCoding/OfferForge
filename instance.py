"""让第二份程序与原版并存。

程序目录里放一个 instance.json（本机文件，不进 git）就启用：

    {"home": "E:/OfferForge", "port": 18791}

home 是原版目录：config.json、secrets.json、projects.json 都直接读那里，不复制密钥。
没有 instance.json 时一切照旧。
"""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def _read(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


INSTANCE = _read(ROOT / "instance.json")
SECONDARY = bool(INSTANCE.get("home"))
HOME = Path(INSTANCE["home"]).resolve() if SECONDARY else ROOT


def read_config() -> dict:
    """原版配置，加上这份实例自己的端口和需要避让的端口。"""
    return apply(_read(HOME / "config.json"))


def apply(config: dict) -> dict:
    if SECONDARY:
        main_port = int(config.get("port", 8790))
        port = int(INSTANCE.get("port", main_port + 1))
        config = dict(config, port=port, sync=dict(config.get("sync") or {}, peerPort=main_port))
    return config


def peer_request(port: int, path: str, post: bool = False, timeout: float = 1) -> dict | None:
    """访问本机另一份 OfferForge；没在运行或端口上是别的程序时返回 None。"""
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}", data=b"{}" if post else None,
        headers={"X-OfferLib": "1"}, method="POST" if post else "GET")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            data = json.load(response)
            return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None
