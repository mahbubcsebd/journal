@echo off
title SMC Server
cd /d "%~dp0..\server"
:loop
call npm run start
echo [%date% %time%] Server stopped. Restarting in 5s...
ping -n 6 127.0.0.1 >nul
goto loop
