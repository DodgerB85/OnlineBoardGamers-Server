@echo off
rem Build the LBR rules engine for local Windows dev.
rem Linux/deployment builds LBR/lbr_rules.so with engine/lbr-web/build_native.sh instead.
setlocal
set "ENGINE=%~dp0engine"

if not exist "%ENGINE%\lbr-web\Cargo.toml" (
    echo Initialising the LBR engine submodule...
    git -C "%~dp0.." submodule update --init --recursive || goto :fail
)

rem A fresh clone leaves the engine on a detached HEAD; commits made there are
rem lost on the next submodule update.
git -C "%ENGINE%" symbolic-ref -q --short HEAD >nul 2>nul || echo WARNING: engine is on a detached HEAD. Before committing: git -C LBR\engine switch lbr-rules-bindings

rem This .pyd is built from the engine working tree, so uncommitted edits never
rem reach the live site even though they pass local tests.
for /f %%i in ('git -C "%ENGINE%" status --porcelain') do set "DIRTY=1"
if defined DIRTY echo WARNING: engine has uncommitted changes; the live build will not have them.

where cargo >nul 2>nul || goto :nocargo
cd /d "%ENGINE%\lbr-web" || goto :fail
cargo build --release --features python || goto :fail
copy /y "target\release\lbr_rules.dll" "..\..\lbr_rules.pyd" >nul || goto :busy
for /f %%i in ('git -C "%ENGINE%" rev-parse --short HEAD') do set "SHA=%%i"
echo Built LBR\lbr_rules.pyd from engine %SHA%
exit /b 0

:nocargo
echo Rust toolchain not found. Install it from https://rustup.rs
exit /b 1

:busy
echo Cannot overwrite LBR\lbr_rules.pyd. Close the running Django server, then rerun.
exit /b 1

:fail
echo Engine build failed.
exit /b 1
