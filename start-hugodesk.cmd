@echo off
REM Double-click to start HugoDesk (Windows). The work is done by start-hugodesk.ps1 (PowerShell).
REM Options are passed on, e.g.:  start-hugodesk.cmd -Site "C:\path\to\my-hugo-site" -Remember
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-hugodesk.ps1" %*
