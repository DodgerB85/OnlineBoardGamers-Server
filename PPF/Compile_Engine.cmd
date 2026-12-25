@echo off
rem Build the PPF rules engine for local Windows dev.
rem Linux and the Docker images build PPF/ppf_engine.so with engine/build_native.sh instead.
setlocal
set "ENGINE=%~dp0engine"

where cargo >nul 2>nul || goto :nocargo
cd /d "%ENGINE%" || goto :fail
cargo build --release --features python || goto :fail
copy /y "target\release\ppf_engine.dll" "..\ppf_engine.pyd" >nul || goto :busy
echo Built PPF\ppf_engine.pyd
exit /b 0

:nocargo
echo Rust toolchain not found. Install it from https://rustup.rs
exit /b 1

:busy
echo Cannot overwrite PPF\ppf_engine.pyd. Close the running Django server, then rerun.
exit /b 1

:fail
echo Engine build failed.
exit /b 1
