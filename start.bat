@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist .env goto havenv
copy .env.example .env >nul
echo.
echo اكتب باسورد الدخول (8 حروف فأكتر، ومش 012012 ولا 123456):
set /p VHUB_PW=Password: 
if "%VHUB_PW%"=="" goto havenv
powershell -NoProfile -Command "$l=[IO.File]::ReadAllLines('.env') | ForEach-Object { if ($_ -match '^ADMIN_PASSWORD=') { 'ADMIN_PASSWORD=' + $env:VHUB_PW } else { $_ } }; [IO.File]::WriteAllLines('.env',$l)"
set VHUB_PW=
:havenv
echo [1/3] Python (محرك الاستخراج)...
python -m pip install -q --upgrade -r requirements.txt
python -m playwright install chromium
echo [2/3] Node packages...
call npm install --no-audit --no-fund --omit=dev
echo [3/3] http://localhost:3000
start http://localhost:3000
node server.js
pause
