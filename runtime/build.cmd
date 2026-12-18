@echo off
call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars32.bat" >nul || exit /b 1
%windir%\Microsoft.NET\Framework\v4.0.30319\csc /nologo /unsafe /optimize+ /target:library /out:ZanUI.dll /r:System.Web.Extensions.dll /resource:ModsActive.png /resource:ModsIdle.png Skin.cs Layout.cs Renderer.cs Game.cs Selection.cs Layer.cs || exit /b 1
%windir%\Microsoft.NET\Framework\v4.0.30319\csc /nologo /target:winexe /r:ZanUI.dll /out:ZanPreview.exe Preview.cs || exit /b 1
%windir%\Microsoft.NET\Framework\v4.0.30319\csc /codepage:65001 /nologo /target:winexe /r:System.Web.Extensions.dll /r:ZanUI.dll /out:ZanDesigner.exe Designer.cs || exit /b 1
%windir%\Microsoft.NET\Framework\v4.0.30319\csc /nologo /r:System.Web.Extensions.dll /r:ZanUI.dll Viewport.cs || exit /b 1
if exist ZanBridge.dll if "%1"=="managed" exit /b 0
cl /nologo /utf-8 /clr /O2 /LD /MD Bridge.cpp /link /OUT:ZanBridge.dll user32.lib
