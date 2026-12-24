#!/usr/bin/env python3
"""服务端发 APNs 推送（.p8 密钥 + ES256 JWT + HTTP/2）。

不含任何真实密钥：team/key/bundle/私钥路径全部走环境变量。

环境变量：
  APNS_TEAM_ID     Apple Developer Team ID（10 位）
  APNS_KEY_ID      .p8 密钥的 Key ID（10 位，建密钥时显示）
  APNS_KEY_PATH    .p8 文件路径（或用 APNS_KEY_PEM 直接给 PEM 文本，\\n 转义可）
  APNS_BUNDLE_ID   App bundle id，默认 com.example.stocks（HD 版 com.example.stocks.hd）
  APNS_ENV         sandbox | production，默认 production（--env 可覆盖）
  APNS_TOKEN_CACHE provider JWT 缓存文件，默认 ~/.cache/stockslive/apns-jwt.json

依赖：PyJWT、cryptography（签 ES256）；发请求优先 httpx[http2]，
没有 httpx 时回退系统 curl（需带 nghttp2，`curl --version` 看 Features）。

用法：
  APNS_TEAM_ID=XXXX APNS_KEY_ID=YYYY APNS_KEY_PATH=/path/AuthKey_YYYY.p8 \
    python3 tools/apns_push.py --env sandbox --token <deviceToken> \
    --title "到点提醒" --body "开盘了"

注意环境别搞混：Xcode 直装的包 token 属于 sandbox（api.sandbox.push.apple.com），
TestFlight / App Store 包属于 production。发错环境会回 BadDeviceToken。
provider JWT 苹果要求 20–60 分钟内复用、别每条都新签（会 TooManyProviderTokenUpdates），
本脚本缓存 50 分钟。
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HOSTS = {
    "sandbox": "api.sandbox.push.apple.com",
    "production": "api.push.apple.com",
}
JWT_MAX_AGE = 50 * 60  # 秒；苹果上限 60 分钟，留余量


def die(msg: str, code: int = 2) -> "SystemExit":
    print(f"错误：{msg}", file=sys.stderr)
    raise SystemExit(code)


def load_private_key() -> str:
    pem = os.environ.get("APNS_KEY_PEM", "").strip()
    if pem:
        return pem.replace("\\n", "\n")
    path = os.environ.get("APNS_KEY_PATH", "").strip()
    if not path:
        die("缺 APNS_KEY_PATH（.p8 文件路径）或 APNS_KEY_PEM")
    p = Path(path).expanduser()
    if not p.is_file():
        die(f".p8 文件不存在：{p}")
    return p.read_text(encoding="utf-8")


def provider_jwt(team_id: str, key_id: str) -> str:
    """取（或新签）provider JWT，缓存复用，避免触发苹果的更新频率限制。"""
    cache_path = Path(
        os.environ.get("APNS_TOKEN_CACHE", "~/.cache/stockslive/apns-jwt.json")
    ).expanduser()
    now = int(time.time())
    try:
        cached = json.loads(cache_path.read_text(encoding="utf-8"))
        if (
            cached.get("team") == team_id
            and cached.get("kid") == key_id
            and now - int(cached.get("iat", 0)) < JWT_MAX_AGE
            and cached.get("jwt")
        ):
            return str(cached["jwt"])
    except (OSError, ValueError, TypeError):
        pass

    try:
        import jwt  # PyJWT
    except ImportError:
        die("缺依赖 PyJWT/cryptography：pip install 'PyJWT[crypto]'")

    token = jwt.encode(
        {"iss": team_id, "iat": now},
        load_private_key(),
        algorithm="ES256",
        headers={"kid": key_id},
    )
    if isinstance(token, bytes):  # 老版本 PyJWT 返回 bytes
        token = token.decode("utf-8")
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(
            json.dumps({"team": team_id, "kid": key_id, "iat": now, "jwt": token}),
            encoding="utf-8",
        )
        cache_path.chmod(0o600)
    except OSError:
        pass  # 缓存写不了不影响本次发送
    return token


def build_payload(args: argparse.Namespace) -> dict:
    aps: dict = {
        "alert": {"title": args.title, "body": args.body},
        "sound": args.sound,
    }
    if args.badge is not None:
        aps["badge"] = args.badge
    if args.category:
        aps["category"] = args.category
    if args.thread_id:
        aps["thread-id"] = args.thread_id
    if args.mutable_content:
        aps["mutable-content"] = 1
    payload: dict = {"aps": aps}
    for item in args.data or []:
        if "=" not in item:
            die(f"--data 需要 key=value 形式：{item!r}")
        k, v = item.split("=", 1)
        payload[k] = v
    return payload


def send_httpx(url: str, headers: dict, body: bytes) -> tuple[int, dict, str]:
    import httpx  # 需要 httpx[http2]

    with httpx.Client(http2=True, timeout=15) as client:
        resp = client.post(url, headers=headers, content=body)
    return resp.status_code, dict(resp.headers), resp.text


def send_curl(url: str, headers: dict, body: bytes) -> tuple[int, dict, str]:
    cmd = ["curl", "-sS", "--http2", "-X", "POST", url,
           "-w", "\n%{http_code}", "--data-binary", "@-"]
    for k, v in headers.items():
        cmd += ["-H", f"{k}: {v}"]
    proc = subprocess.run(cmd, input=body, capture_output=True, timeout=30)
    if proc.returncode != 0:
        die(f"curl 失败（是否支持 HTTP/2？）：{proc.stderr.decode(errors='replace').strip()}")
    text = proc.stdout.decode(errors="replace")
    payload_text, _, code = text.rpartition("\n")
    return int(code or 0), {}, payload_text


def main() -> int:
    ap = argparse.ArgumentParser(description="发一条 APNs 推送（.p8 + ES256 JWT）")
    ap.add_argument("--token", required=True, help="device token（hex，App 上报的那个）")
    ap.add_argument("--title", required=True, help="通知标题")
    ap.add_argument("--body", default="", help="通知正文")
    ap.add_argument("--env", choices=sorted(HOSTS),
                    default=os.environ.get("APNS_ENV", "production"),
                    help="sandbox=Xcode 直装包，production=TestFlight/App Store（默认取 APNS_ENV）")
    ap.add_argument("--badge", type=int, default=None, help="角标数字")
    ap.add_argument("--sound", default="default", help="声音，默认 default；可用 alarm.wav")
    ap.add_argument("--category", default=None, help="通知 category，如 WK_ALARM（带按钮）")
    ap.add_argument("--thread-id", default=None, help="分组 thread-id，如 wk-alarm")
    ap.add_argument("--collapse-id", default=None, help="apns-collapse-id，同 id 后发覆盖先发")
    ap.add_argument("--priority", type=int, choices=[5, 10], default=10,
                    help="10=立即，5=省电延后（默认 10）")
    ap.add_argument("--expiration", type=int, default=0,
                    help="apns-expiration epoch 秒，0=不存留只试一次（默认）")
    ap.add_argument("--mutable-content", action="store_true",
                    help="aps.mutable-content=1（给通知扩展改内容用）")
    ap.add_argument("--data", action="append", metavar="KEY=VALUE",
                    help="自定义 payload 字段，可重复，如 --data id=task123")
    ap.add_argument("--dry-run", action="store_true",
                    help="只打印将要发送的请求（JWT 打码），不真发")
    args = ap.parse_args()

    device_token = args.token.strip().lower().replace(" ", "").replace("<", "").replace(">", "")
    if not device_token or any(c not in "0123456789abcdef" for c in device_token):
        die("--token 不是合法的 hex device token")
    if len(device_token) < 64:
        print(f"警告：token 只有 {len(device_token)} 位 hex，通常是 64 位，别拿错了",
              file=sys.stderr)

    team_id = os.environ.get("APNS_TEAM_ID", "").strip()
    key_id = os.environ.get("APNS_KEY_ID", "").strip()
    bundle_id = os.environ.get("APNS_BUNDLE_ID", "com.example.stocks").strip()
    if not team_id:
        die("缺环境变量 APNS_TEAM_ID")
    if not key_id:
        die("缺环境变量 APNS_KEY_ID")

    payload = build_payload(args)
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    url = f"https://{HOSTS[args.env]}/3/device/{device_token}"
    headers = {
        "authorization": "bearer <jwt>",
        "apns-topic": bundle_id,
        "apns-push-type": "alert",
        "apns-priority": str(args.priority),
        "apns-expiration": str(args.expiration),
        "content-type": "application/json",
    }
    if args.collapse_id:
        headers["apns-collapse-id"] = args.collapse_id

    if args.dry_run:
        print(f"POST {url}")
        for k, v in headers.items():
            print(f"{k}: {v}")
        print(body.decode("utf-8"))
        return 0

    headers["authorization"] = f"bearer {provider_jwt(team_id, key_id)}"
    try:
        status, resp_headers, resp_text = send_httpx(url, headers, body)
    except ImportError:
        status, resp_headers, resp_text = send_curl(url, headers, body)

    if status == 200:
        apns_id = resp_headers.get("apns-id", "")
        print(f"已发送（{args.env}）" + (f"，apns-id={apns_id}" if apns_id else ""))
        return 0
    reason = resp_text.strip()
    try:
        reason = json.loads(resp_text).get("reason", reason)
    except ValueError:
        pass
    print(f"发送失败 HTTP {status}：{reason}", file=sys.stderr)
    hints = {
        "BadDeviceToken": "token 与环境不匹配（sandbox/production 搞混）或 token 已失效，应从库里删掉",
        "Unregistered": "App 已卸载或 token 失效，应从库里删掉",
        "InvalidProviderToken": "JWT 无效：查 team/key id 与 .p8 是否同一把钥匙",
        "ExpiredProviderToken": "JWT 过期：删掉缓存文件重试",
        "TooManyProviderTokenUpdates": "JWT 换太勤：等几分钟，之后靠缓存复用",
        "DeviceTokenNotForTopic": "token 不属于这个 bundle id（iPhone/HD 版别混）",
        "PayloadTooLarge": "payload 超过 4KB",
    }
    if reason in hints:
        print(f"提示：{hints[reason]}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
