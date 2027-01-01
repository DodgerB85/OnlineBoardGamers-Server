@echo off

REM Set the base directory to the current directory where the script is run
SET OBG_HOME=%~dp0

echo Starting OBG Development Environment...

REM --- Activate the virtual environment using the variable ---
if exist "%OBG_HOME%\.venv\Scripts\activate" (
    call "%OBG_HOME%\.venv\Scripts\activate"
) else (
    call "%OBG_HOME%\.venv_local\Scripts\activate"
)

REM Check if activation was successful (optional)
IF ERRORLEVEL 1 (
    echo Failed to activate virtual environment. Exiting.
    pause
    exit /b 1
)

echo Virtual environment activated.

REM LBR runs its rules in a native Rust module; without it every LBR move fails.
if not exist "%OBG_HOME%LBR\lbr_rules.pyd" echo WARNING: LBR rules module missing. Run LBR\Compile_Engine.cmd.

REM PPF does the same; without it its moves fail.
if not exist "%OBG_HOME%PPF\ppf_engine.pyd" echo WARNING: PPF rules module missing. Run PPF\Compile_Engine.cmd.
if not exist "%OBG_HOME%JCS\jcs_engine.pyd" echo WARNING: JCS rules module missing. Run JCS\Compile_Engine.cmd.

REM --- Set Local Environment Variables for Django-decouple ---
REM These values will override any existing .env file settings when Django runs.
REM Add any other variables you need here:
set ALLOWED_HOSTS=127.0.0.1,localhost
REM DEBUG=yes
REM LOCAL_DB_NAME=xx
REM LOCAL_DB_USER=xx
REM LOCAL_DB_PWD=xx
REM LOCAL_DB_HOST=xx


REM --- Start Django runserver in a separate command prompt window ---
REM This command runs from the root directory defined by OBG_HOME
start "Django Server" /D "%OBG_HOME%" cmd /k python manage.py runserver
start "Django cluster" /D "%OBG_HOME%" cmd /k python manage.py qcluster

echo Django server started.

REM --- Start Vue development servers in separate command prompt windows ---
REM Using the /D flag with the variable to change directory for each 'start' command

start "Vue Bus" /D "%OBG_HOME%\BUS\vueBUS" cmd /c "call npm run dev"
echo Bus server started.

start "Vue Cns" /D "%OBG_HOME%\CNS\vueCNS" cmd /c "call npm run dev"
echo CNS server started.

start "Vue AQY" /D "%OBG_HOME%\AQY\vueAQY" cmd /c "call npm run dev"
echo AQY server started.

start "Vue KFW" /D "%OBG_HOME%\KFW\vueKFW" cmd /c "call npm run dev"
echo KFW server started.

start "Vue WEB" /D "%OBG_HOME%\WEB\vueWEB" cmd /c "call npm run dev"
echo WEB server started.

start "Vue TGZ" /D "%OBG_HOME%\TGZ\vueTGZ" cmd /c "call npm run dev"
echo TGZ server started.

start "Vue IND" /D "%OBG_HOME%\IND\vueIND" cmd /c "call npm run dev"
echo IND server started.

start "Vue RNB" /D "%OBG_HOME%\RNB\vueRNB" cmd /c "call npm run dev"
echo RNB server started.

start "Vue HEX" /D "%OBG_HOME%\HEX\vueHEX" cmd /c "call npm run dev"
echo HEX server started.

start "Vue BSL" /D "%OBG_HOME%\BSL\vueBSL" cmd /c "call npm run dev"
echo BSL server started.

start "Vue EST" /D "%OBG_HOME%\EST\vueEST" cmd /c "call npm run dev"
echo EST server started.

start "Vue DDL" /D "%OBG_HOME%\DDL\vueDDL" cmd /c "call npm run dev"
echo DDL server started.

start "Vue FCM" /D "%OBG_HOME%\FCM\vueFCM" cmd /c "call npm run dev"
echo FCM server started.

start "Vue URR" /D "%OBG_HOME%\URR\vueURR" cmd /c "call npm run dev"
echo URR server started.

start "Vue NTR" /D "%OBG_HOME%\NTR\vueNTR" cmd /c "call npm run dev"
echo NTR server started.

start "Vue ROW" /D "%OBG_HOME%\ROW\vueROW" cmd /c "call npm run dev"
echo ROW server started.

start "Vue UND" /D "%OBG_HOME%\UND\vueUND" cmd /c "call npm run dev"
echo UND server started.

start "Vue LBR" /D "%OBG_HOME%\LBR\vueLBR" cmd /c "call npm run dev"
echo LBR server started.

start "Vue PPF" /D "%OBG_HOME%\PPF\vuePPF" cmd /c "call npm run dev"
echo PPF server started.

start "Vue JCS" /D "%OBG_HOME%\JCS\vueJCS" cmd /c "call npm run dev"
echo JCS server started.

echo.
echo ==================================================
echo Batch script finished starting all processes.
echo Keep the new command prompt windows open to run the servers.
echo ==================================================

REM Optional: pause the current window if you want to read the final messages
REM pause
