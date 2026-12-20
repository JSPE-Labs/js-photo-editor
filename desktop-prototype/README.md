# JS Photo Editor — Windows Desktop Host (`desktop-prototype/`)

Tauri 2 + WebView2 standalone Windows 64-bit host wrapping the shared `ui-prototype/` frontend with native file access, HDR display support, and detached color grading windows.

## Prerequisites

- Windows 10/11 x64
- Node.js 24+
- Rust MSVC toolchain & Visual Studio C++ Build Tools
- Microsoft Edge WebView2 Runtime

## Build

Run from the repository root:

```powershell
.\desktop-prototype\build.ps1 -Release
```

Optional environment variables:
- `CARGO_TARGET_DIR`: custom Cargo build directory (defaults to `desktop-prototype/src-tauri/target`)
- `JSPE_WEB_NR_MODEL`: path to `selected-modes.jspe-mixed` (downloadable from GitHub Releases)
- `JSPE_AINR_LOCAL_ADAPTER`: path to local AINR adapter binary
- `JSPE_NR_CLI`: path to `native-nr` CLI executable

Output binary: `desktop-prototype/dist/js-photo-editor-desktop.exe`.
