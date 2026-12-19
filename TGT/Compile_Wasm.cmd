@echo off
rem Build the TGT browser AI policy Wasm into TGT\static\TGT\ai for local dev.
setlocal
set "ENGINE=%~dp0engine"
where wasm-pack >nul 2>nul || goto :nowasm
cd /d "%ENGINE%" || goto :fail
set "RUSTFLAGS=-C target-feature=+simd128 -C strip=symbols"
wasm-pack build --target web --release --no-opt --no-pack -d out --no-default-features --features wasm || goto :fail
if not exist "..\static\TGT\ai" mkdir "..\static\TGT\ai"
copy /y "out\tgt_engine.js" "..\static\TGT\ai\tgt_policy.mjs" >nul || goto :fail
copy /y "out\tgt_engine_bg.wasm" "..\static\TGT\ai\tgt_policy_bg.wasm" >nul || goto :fail
if exist "weights\best.bin" copy /y "weights\best.bin" "..\static\TGT\ai\tgt_weights.bin" >nul || goto :fail
for %%P in (2 3 4 5) do if exist "weights\best_%%Pp.bin" copy /y "weights\best_%%Pp.bin" "..\static\TGT\ai\tgt_weights_%%Pp.bin" >nul || goto :fail
rmdir /s /q out
echo Built TGT\static\TGT\ai\
exit /b 0

:nowasm
echo wasm-pack not found. Install it with: cargo install wasm-pack --version 0.15.1 --locked
exit /b 1

:fail
echo TGT Wasm build failed.
exit /b 1
