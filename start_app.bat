@echo off
cd /d "%~dp0"
start "OncoVision AI API" cmd /k start_backend.bat
start "OncoVision AI UI" cmd /k start_frontend.bat