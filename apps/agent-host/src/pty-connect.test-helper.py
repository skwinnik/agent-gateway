"""Run the host CLI under a private PTY and supply one hidden link."""

import os
import pty
import select
import signal
import subprocess
import sys
import termios
import time


def main():
    node, entry, state_dir = sys.argv[1:4]
    link = sys.stdin.buffer.readline(2049)
    if not link or len(link) > 2048 or not link.endswith(b"\n"):
        return 2
    master, slave = pty.openpty()
    child = subprocess.Popen(
        [node, entry, "connect", "--state-dir", state_dir],
        stdin=slave,
        stdout=slave,
        stderr=slave,
        start_new_session=True,
        close_fds=True,
    )
    os.close(slave)
    deadline = time.monotonic() + 12
    output = bytearray()
    sent = False
    try:
        while time.monotonic() < deadline:
            readable, _, _ = select.select([master], [], [], 0.1)
            if readable:
                try:
                    part = os.read(master, 4096)
                except OSError:
                    break
                if not part:
                    break
                output.extend(part)
                if len(output) > 8192:
                    return 2
                if not sent and b"Enrollment link: " in output:
                    flags = termios.tcgetattr(master)[3]
                    if flags & (termios.ECHO | termios.ICANON):
                        return 2
                    os.write(master, link)
                    sent = True
                sys.stdout.buffer.write(part)
                sys.stdout.buffer.flush()
            if child.poll() is not None and not readable:
                break
        if child.poll() is None:
            try:
                child.wait(timeout=1)
            except subprocess.TimeoutExpired:
                return 2
        if not sent:
            return 2
        return child.returncode
    finally:
        if child.poll() is None:
            os.killpg(child.pid, signal.SIGKILL)
        child.wait(timeout=2)
        os.close(master)


if __name__ == "__main__":
    sys.exit(main())
