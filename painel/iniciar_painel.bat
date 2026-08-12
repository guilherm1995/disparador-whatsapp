@echo off
echo ===============================================
echo   Painel Operacional - Confirmacao de Agenda WhatsApp
echo ===============================================
echo.
echo Instalando dependencias Python (so demora na primeira vez)...
pip install -r requirements.txt
echo.
echo Abrindo o painel...
python painel_operacional.py
pause
