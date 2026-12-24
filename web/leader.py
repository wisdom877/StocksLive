"""多 worker 选主（批次4架构）：flock 文件锁选一个 leader 跑后台任务。

后台循环（report sync / livefeed / 个股新闻 / 休市同步）、brief、monitor、
启动一次性任务（sync/purge/prune/预热）只在 leader worker 执行，避免
多 worker 重复抓取、重复写笔记（monitor 冷却在内存）、重复推送。
行情预热 _warm_market_loop 不在此列：每个 worker 都要暖自己的行情缓存。

机制：lifespan 时 try_acquire() 非阻塞抢 data/worker-leader.lock 的 flock，
抢到即 leader 并持有 fd 到进程退出（崩溃时内核自动释放）；没抢到的
follower 每 15 秒重试，leader 死了自动接管并启动后台任务。
单 worker 时必然抢到，行为与选主前一致。
STOCK_NO_LEADER_ELECTION=1 可关闭选主（每进程都自认 leader，仅调试用，
多 worker 下会恢复重复执行，不要在生产开）。
"""
from __future__ import annotations

import fcntl
import logging
import os
from pathlib import Path

BASE = Path(__file__).resolve().parent
DATA = BASE / "data"
LOCK_PATH = DATA / "worker-leader.lock"
log = logging.getLogger("stock-site")

_fd: int | None = None
_is_leader = False


def try_acquire() -> bool:
    """非阻塞抢 leader；已是 leader 直接返回 True。"""
    global _fd, _is_leader
    if _is_leader:
        return True
    if os.environ.get("STOCK_NO_LEADER_ELECTION") == "1":
        _is_leader = True
        log.warning("STOCK_NO_LEADER_ELECTION=1：跳过选主，本进程自认 leader pid=%s",
                    os.getpid())
        return True
    try:
        DATA.mkdir(parents=True, exist_ok=True)
        fd = os.open(LOCK_PATH, os.O_CREAT | os.O_RDWR | os.O_CLOEXEC, 0o600)
    except OSError as e:
        # 锁文件都打不开时宁可自认 leader 也不能让后台任务全停（单机部署）
        log.warning("leader 锁文件打开失败 %s，自认 leader", e)
        _is_leader = True
        return True
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return False
    except OSError as e:
        os.close(fd)
        log.warning("leader flock 失败 %s，自认 leader", e)
        _is_leader = True
        return True
    _fd = fd
    _is_leader = True
    try:
        os.ftruncate(fd, 0)
        os.write(fd, f"{os.getpid()}\n".encode())
    except OSError:
        pass
    log.info("本 worker 成为 leader pid=%s，后台任务在此执行", os.getpid())
    return True


def is_leader() -> bool:
    return _is_leader


def leader_pid() -> int | None:
    """锁文件里记录的 leader pid（仅供 health/日志展示，不作判断依据）。"""
    try:
        return int(LOCK_PATH.read_text().strip())
    except Exception:
        return None
