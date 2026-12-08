@echo off
setlocal enabledelayedexpansion

echo ==================================================
echo Analyzing system environments...
echo ==================================================

REM --- REQUIREMENTS CONFIGURATION ---
set "MIN_PY_MAJOR=3"
set "MIN_PY_MINOR=12"
set "MIN_NODE_MAJOR=22"
set "MIN_NODE_MINOR=12"

REM --- DETECT AND PARSE PYTHON VERSION ---
set "PY_VERSION=Unknown"
set "NEED_PY_WARN=0"
for /f "tokens=2" %%i in ('python --version 2^>nul') do set "PY_VERSION=%%i"
if "%PY_VERSION%"=="Unknown" (
    set "NEED_PY_WARN=1"
) else (
    for /f "tokens=1,2 delims=." %%a in ("%PY_VERSION%") do (
        set "PY_MAJOR=%%a"
        set "PY_MINOR=%%b"
    )
    if !PY_MAJOR! lss %MIN_PY_MAJOR% set "NEED_PY_WARN=1"
    if !PY_MAJOR! equ %MIN_PY_MAJOR% if !PY_MINOR! lss %MIN_PY_MINOR% set "NEED_PY_WARN=1"
)

REM --- DETECT AND PARSE NODE.JS VERSION ---
set "NODE_VERSION=Unknown"
set "NEED_NODE_WARN=0"
for /f %%i in ('node -v 2^>nul') do set "NODE_VERSION=%%i"
if "%NODE_VERSION%"=="Unknown" (
    set "NEED_NODE_WARN=1"
) else (
    set "CLEAN_NODE=!NODE_VERSION:v=!"
    for /f "tokens=1,2 delims=." %%a in ("!CLEAN_NODE!") do (
        set "NODE_MAJOR=%%a"
        set "NODE_MINOR=%%b"
    )
    if !NODE_MAJOR! lss %MIN_NODE_MAJOR% set "NEED_NODE_WARN=1"
    if !NODE_MAJOR! equ %MIN_NODE_MAJOR% if !NODE_MINOR! lss %MIN_NODE_MINOR% set "NEED_NODE_WARN=1"
)

REM --- DISPLAY CAUTION SCREEN IF REQ NOT MET ---
if "%NEED_PY_WARN%"=="1" goto SHOW_CAUTION
if "%NEED_NODE_WARN%"=="1" goto SHOW_CAUTION
goto START_SETUP

:SHOW_CAUTION
echo .
echo *******************************************************************************
echo !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!  CAUTION  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
echo *******************************************************************************
echo  Your system environment does not meet the recommended requirements.
echo  If this setup script fails or crashes, please update your tools.
echo.
if "%NEED_PY_WARN%"=="1" (
echo  [-] PYTHON VERSION CHECK: FAILED
echo      Detected: %PY_VERSION% ^| Required: %MIN_PY_MAJOR%.%MIN_PY_MINOR%.x or higher
echo      * WHY: Django 6 requires Python 3.12+. Older versions will block 'pip install'.
echo      * FIX: Download Python 3.12+ from https://python.org
echo             Ensure "Add python.exe to PATH" is checked during installation.
echo             Delete the '.venv_local' folder before running this script again.
echo.
) else (
echo  [+] PYTHON VERSION CHECK: PASSED ^(%PY_VERSION%^)
echo.
)
if "%NEED_NODE_WARN%"=="1" (
echo  [-] NODE.JS VERSION CHECK: FAILED
echo      Detected: %NODE_VERSION% ^| Required: v%MIN_NODE_MAJOR%.%MIN_NODE_MINOR%.x or higher
echo      * WHY: Vite 7/8 needs Node 22.12+ (or 20.19+) to run the Vue dev servers.
echo      * FIX: Download the latest LTS version (v24+) from https://nodejs.org
echo.
) else (
echo  [+] NODE.JS VERSION CHECK: PASSED ^(%NODE_VERSION%^)
echo.
)
echo *******************************************************************************
echo  Press ANY KEY to try running the script anyway...
echo *******************************************************************************
pause > nul
echo.

:START_SETUP
echo Setting up local development environment...

REM The LBR rules engine is a git submodule; a fresh clone leaves it empty.
if not exist "LBR\engine\lbr-web\Cargo.toml" (
    echo Initialising the LBR engine submodule...
    git submodule update --init --recursive
)

REM Create virtual environment if it doesn't exist
if not exist ".venv_local" (
    echo Creating virtual environment...
    python -m venv .venv_local
)

REM Activate virtual environment
echo Activating virtual environment...
call ".venv_local\Scripts\activate"

REM Install requirements
echo Installing Python requirements...
pip install -r requirements.txt

REM Install development requirements if available
if exist "requirements-dev.txt" (
    echo Installing development requirements...
    pip install -r requirements-dev.txt
)

REM Copy .env.docker to .env, but never clobber an existing one
if not exist ".env" (
    if exist ".env.docker" (
        echo Copying .env.docker to .env...
        copy ".env.docker" ".env"
    ) else (
        echo Warning: .env.docker not found, creating basic .env...
        echo DEBUG=True > .env
        echo LOCAL_USER=True >> .env
        echo LOCAL_USER_SQLITE3=True >> .env
    )
) else (
    echo .env already exists, leaving it alone.
)

REM Quick setup uses SQLite. Only switch an .env copied from .env.docker;
REM leave a custom MySQL .env alone.
findstr /C:"LOCAL_DB_HOST=\"db\"" ".env" >nul
if not errorlevel 1 (
    echo Setting SQLite3 configuration...
    python -c "import fileinput; import sys; [print(line.replace('LOCAL_USER_SQLITE3=False', 'LOCAL_USER_SQLITE3=True'), end='') for line in fileinput.input('.env', inplace=True)]"
) else (
    echo Existing .env is not the .env.docker template; leaving its database settings alone.
)

REM Install and build every Vue client. The *vuedist output is gitignored, so a
REM fresh clone has no playable pages until this runs.
echo Building Vue clients...
node tools\build_vue.mjs
if errorlevel 1 echo WARNING: a Vue client failed to build. Run: node tools\build_vue.mjs

REM Run database migrations
echo Running database migrations...
python manage.py migrate

REM Create superuser automatically
echo Creating superuser...
set DJANGO_SUPERUSER_USERNAME=admin
set DJANGO_SUPERUSER_EMAIL=admin@admin.com
python manage.py createsuperuser --noinput --username %DJANGO_SUPERUSER_USERNAME% --email %DJANGO_SUPERUSER_EMAIL% || echo Superuser may already exist

REM Set password for admin user
echo Setting admin password...
set DJANGO_SETTINGS_MODULE=OnlineBoardGamers.settings
python -c "import os; os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'OnlineBoardGamers.settings'); import django; django.setup(); from Lobby.models import User; admin = User.objects.get(username='admin'); admin.set_password('password'); admin.save()"

REM Load initial users
echo Loading initial users...
python manage.py loaddata initial_users.json

REM Give the fixture users the admin password hash (in the database only)
echo Updating initial users' passwords...
python quick_setup_update_user_passwords.py

REM LBR keeps its rules in a native Rust module; without it LBR is unplayable.
where cargo >nul 2>nul
if errorlevel 1 (
    echo WARNING: Rust not found. LBR needs it: install from https://rustup.rs, then run LBR\Compile_Engine.cmd
) else (
    call "LBR\Compile_Engine.cmd"
    if errorlevel 1 echo WARNING: the LBR engine build failed. Run LBR\Compile_Engine.cmd to see why.
)

echo.
echo ==================================================
echo Quick setup complete!
echo The project is now configured for local SQLite3 development.
echo.
echo You can now run: QuickRun.bat
echo ==================================================
pause
