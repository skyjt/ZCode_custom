#!/usr/bin/env python3
"""在 Linux 上汇总当前用户的 AIbuddy 进程树。仅依赖 Python 3 标准库。"""
import argparse
import os
import sys
import time


def read_stat(pid):
    # comm 可含空格和括号，从最后一个右括号之后读取 state 及后续字段。
    with open("/proc/{}/stat".format(pid), "rb") as stream:
        parts = stream.read().rsplit(b") ", 1)[1].split()
    return int(parts[1]), int(parts[19]), int(parts[11]) + int(parts[12]), int(parts[21])


def read_pss(pid):
    with open("/proc/{}/smaps_rollup".format(pid), "rb") as stream:
        for line in stream:
            if line.startswith(b"Pss:"):
                return int(line.split()[1])
    return None


def sample(with_pss):
    uid = os.getuid()
    children, processes, pending = {}, {}, []
    for entry in os.scandir("/proc"):
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        try:
            if entry.stat().st_uid != uid:
                continue
            parent, start, ticks, pages = read_stat(pid)
            children.setdefault(parent, []).append(pid)
            processes[pid] = (start, ticks, pages)
            exe = os.path.basename(os.readlink(entry.path + "/exe"))
            if exe.lower() == "aibuddy":
                pending.append(pid)
        except (OSError, IndexError, ValueError):
            continue  # 采样时子进程可能已退出。

    usage = {}
    rss_pages = 0
    pss_kb = 0 if with_pss else None
    while pending:
        pid = pending.pop()
        start, ticks, pages = processes[pid]
        # 同名子进程只计一次，PID 被系统重用时不能继承上一进程的 CPU 时间。
        if (pid, start) in usage:
            continue
        usage[(pid, start)] = ticks
        rss_pages += pages
        pending.extend(children.get(pid, ()))
        if pss_kb is not None:
            try:
                value = read_pss(pid)
                pss_kb = None if value is None else pss_kb + value
            except (OSError, ValueError):
                pss_kb = None
    return usage, rss_pages * os.sysconf("SC_PAGE_SIZE") / 1048576, pss_kb


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--interval", type=int, default=10, help="采样间隔秒数，默认 10")
    parser.add_argument("--samples", type=int, default=60, help="采样次数，默认 60")
    parser.add_argument("--pss", action="store_true", help="额外统计按比例分摊共享页的内存")
    args = parser.parse_args()
    if not sys.platform.startswith("linux") or min(args.interval, args.samples) < 1:
        parser.error("需要 Linux，间隔和次数必须为正整数")
    last, previous = {}, None
    print("time,processes,cpu_percent,rss_mib,pss_mib", flush=True)
    for index in range(args.samples):
        if index:
            time.sleep(args.interval)
        current, rss, pss = sample(args.pss)
        if not current:
            print("没有找到当前用户正在运行的 AIbuddy，采样结束。", file=sys.stderr)
            return
        now = time.monotonic()
        cpu = ""
        if previous is not None:
            ticks = sum(current[key] - last[key] for key in current.keys() & last.keys())
            cpu = "{:.1f}".format(100 * ticks / os.sysconf("SC_CLK_TCK") / (now - previous))
        print(time.strftime("%Y-%m-%d %H:%M:%S"), len(current), cpu, "{:.1f}".format(rss),
              "" if pss is None else "{:.1f}".format(pss / 1024), sep=",", flush=True)
        last, previous = current, now


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
