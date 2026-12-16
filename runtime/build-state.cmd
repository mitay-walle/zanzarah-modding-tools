@echo off
setlocal
if "%~1"=="" exit /b 2
if not exist "%~1\System" mkdir "%~1\System"
pushd "%~1\System" || exit /b 1
call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars32.bat" >nul || exit /b 1
cl /nologo /std:c++17 /O2 /MT /EHsc /LD /utf-8 /Brepro "%~dp0ZanState.cpp" /link /OUT:ZanState.dll /Brepro || exit /b 1
cl /nologo /std:c++17 /O2 /MT /EHsc /utf-8 "%~dp0TestState.cpp" ZanState.lib /link /OUT:TestState.exe || exit /b 1
popd
