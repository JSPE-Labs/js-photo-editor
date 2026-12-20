"""Read-only Win32 check for a running JSPE Desktop process (Python + pywin32).

Detach two panels and run from the repo root, replacing 1234 with the JSPE PID:
  python desktop-prototype/src-tauri/verify-tool-windows.py 1234 2 --click-main
Click the exposed canvas during the countdown. Repeat after refocusing a tool,
moving a panel across monitors, minimizing/restoring main and redetaching.
While minimized the panels should disappear. Switching apps should let another
normal window cover the panels. Closing main should leave no tool windows.
"""

import argparse
import time

import win32con as c
import win32gui as gui
import win32process


def verify(pid, expected, require_main_focus=False):
    windows = []

    def collect(hwnd, _):
        if win32process.GetWindowThreadProcessId(hwnd)[1] == pid and gui.IsWindowVisible(hwnd):
            windows.append(hwnd)
        return True

    gui.EnumWindows(collect, None)
    editors = [h for h in windows if gui.GetWindowText(h).startswith("JS Photo Editor")]
    if len(editors) != 1:
        raise RuntimeError(f"Expected one visible editor for PID {pid}, found {editors}")
    main = editors[0]
    tools = [h for h in windows if h != main and gui.GetClassName(h) == gui.GetClassName(main)]
    if expected < 1 or len(tools) != expected:
        raise RuntimeError(f"Expected {expected} visible tools, found {tools}")
    if require_main_focus and gui.GetForegroundWindow() != main:
        raise RuntimeError("Main was not foreground at sampling time")
    if gui.IsIconic(main) or not gui.IsWindowEnabled(main):
        raise RuntimeError("Main is minimized or disabled")

    # Walk upward from main. Bound the walk in case the desktop changes.
    above = set()
    hwnd = main
    while len(above) < 10000 and not above.issuperset(tools):
        hwnd = gui.GetWindow(hwnd, c.GW_HWNDPREV)
        if not hwnd or hwnd in above:
            break
        above.add(hwnd)

    print(f"PID={pid} main={main:#x} tools={len(tools)}")
    for tool in tools:
        owner = gui.GetWindow(tool, c.GW_OWNER)
        style = gui.GetWindowLong(tool, c.GWL_STYLE)
        extended = gui.GetWindowLong(tool, c.GWL_EXSTYLE)
        print(f"tool={tool:#x} owner={owner:#x} style={style & 0xffffffff:#x} "
              f"exstyle={extended & 0xffffffff:#x} above={tool in above}")
        if (owner != main or tool not in above or style & c.WS_CHILD
                or extended & c.WS_EX_TOPMOST or not gui.IsWindowEnabled(tool)):
            raise RuntimeError(f"Unexpected native tool state for {tool:#x}")
    return main, tools


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pid", type=int)
    parser.add_argument("count", type=int, help="expected visible detached tools")
    parser.add_argument("--click-main", action="store_true")
    args = parser.parse_args()
    if args.click_main:
        print("Click the JSPE canvas within five seconds.", flush=True)
        time.sleep(5)
    verify(args.pid, args.count, args.click_main)
