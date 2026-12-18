@echo off
setlocal
if "%~1"=="" exit /b 2
set "BASE=%~f1"
set "SDL=%TEMP%\ZanPadSDL2\SDL3-3.4.22"
if not exist "%SDL%\lib\x86\SDL3.lib" exit /b 2
pushd "%TEMP%\ZanPadSDL2" || exit /b 1
call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars32.bat" >nul || exit /b 1
python -c "import zipfile,pathlib,sys; pathlib.Path('ZanUI.dll').write_bytes(zipfile.ZipFile(sys.argv[1]).read('System/ZanUI.dll'))" "%BASE%" || exit /b 1
cl /nologo /utf-8 /clr /O2 /LD /MD "%~dp0InputUI.cpp" /link /OUT:ZanInputUI.dll /IMPLIB:ZanInputUI.lib || exit /b 1
cl /nologo /utf-8 /O2 /MT /LD /EHsc /std:c++17 /Brepro /I "%SDL%\include" "%~dp0Input.cpp" "%~dp0..\video\ZZVideo.cpp" /link /Brepro /OUT:binkw32.dll "%SDL%\lib\x86\SDL3.lib" ZanInputUI.lib /DELAYLOAD:ZanInputUI.dll /DELAYLOAD:SDL3.dll delayimp.lib user32.lib || exit /b 1
copy /y "%SDL%\lib\x86\SDL3.dll" . >nul
cl /nologo /utf-8 /O2 /MT /EHsc /std:c++17 /I "%SDL%\include" "%~dp0TestInput.cpp" "%SDL%\lib\x86\SDL3.lib" ZanInputUI.lib /link /DELAYLOAD:ZanInputUI.dll delayimp.lib user32.lib || exit /b 1
TestInput.exe "%~dp0..\Gamepad\Gamepad.ini" || exit /b 1
popd
