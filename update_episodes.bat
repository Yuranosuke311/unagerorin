@echo off
rem Run from this file's folder (repo root) so the task keeps working after the repo is moved.
cd /d "%~dp0"
if not exist logs mkdir logs
.venv\Scripts\python update_episodes.py >> logs\update_episodes.log 2>&1
