@echo off
rem Build the JCS rules engine for local Windows dev.
rem Linux and the Docker images build JCS/jcs_engine.so with engine/build_native.sh instead.
setlocal
set "ENGINE=%~dp0engine"

where cargo >nul 2>nul || goto :nocargo
cd /d "%ENGINE%" || goto :fail
cargo build --release --features python || goto :fail
copy /y "target\release\jcs_engine.dll" "..\jcs_engine.pyd" >nul || goto :busy
echo Built JCS\jcs_engine.pyd
exit /b 0

:nocargo
echo Rust toolchain not found. Install it from https://rustup.rs
exit /b 1

:busy
echo Cannot overwrite JCS\jcs_engine.pyd. Close the running Django server, then rerun.
exit /b 1

:fail
echo Engine build failed.
exit /b 1
