@echo off
title SMC Bridge
cd /d "%~dp0.."
:loop
python bridge\mt5_bridge.py
echo [%date% %time%] Bridge stopped. Restarting in 5s...
ping -n 6 127.0.0.1 >nul
goto loop
