@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ============================================
echo   가상 CNC 트레이너 - 로컬 실행
echo ============================================

where node >nul 2>nul
if errorlevel 1 (
  echo [오류] Node.js 가 설치되어 있지 않습니다.
  echo        https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo 처음 실행: 필요한 패키지를 설치합니다. 잠시 기다려 주세요...
  call npm install
  if errorlevel 1 (
    echo [오류] 패키지 설치에 실패했습니다. 인터넷 연결을 확인하세요.
    pause
    exit /b 1
  )
)

echo.
echo 개발 서버를 시작합니다. 브라우저가 자동으로 열립니다.
echo 주소: http://localhost:5173
echo 끝내려면 이 창에서 Ctrl+C 를 누르거나 창을 닫으세요.
echo.
call npm run dev -- --open

pause
