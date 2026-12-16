#include <windows.h>
#include <ddraw.h>
#using "ZanUI.dll"
using namespace ZanUI;

// Steam 743506, invoked by the settings screen before its software cursor.
// Same current DirectDraw surface as the game raster blitter at 5075f7.
static bool failed=false;
extern "C" __declspec(dllexport) int __cdecl ZanFrame(int* view,int draw){
    if(!view && draw>=2 && draw<=5 && !failed){
        char* context=*(char**)0x61af20;
        int* raster=*(int**)0x607580;
        if(!context || !raster)return 0;
        IDirectDrawSurface7* surface=*(IDirectDrawSurface7**)(context+(int)raster+4);
        HDC dc=nullptr;
        if(!surface || FAILED(surface->GetDC(&dc)))return 0;
        DWORD pid=0;GetWindowThreadProcessId(GetForegroundWindow(),&pid);
        try{
            try{return Game::Modal(System::IntPtr(dc),raster[3],raster[4],draw,pid==GetCurrentProcessId());}
            finally{surface->ReleaseDC(dc);}
        }catch(System::Exception^ e){Game::Log(e->Message);return 0;}
    }
    // A null view with a native button is an optional UI Kit paint request.
    // Older bridges reject it, so the caller still draws its native control.
    if(!view && (unsigned)draw>=65536 && !failed){
        int* btn=(int*)draw;
        char* text=(char*)btn[0x38/4];
        if(!text || !*text || btn[9]<0)return 0;
        int n=(int)strnlen(text,256);
        if(n==256)return 0;
        char* context=*(char**)0x61af20;
        int* raster=*(int**)0x607580;
        if(!context || !raster)return 0;
        IDirectDrawSurface7* surface=*(IDirectDrawSurface7**)(context+(int)raster+4);
        HDC dc=nullptr;
        if(!surface || FAILED(surface->GetDC(&dc)))return 0;
        try{
            try {
                auto label=gcnew System::String(text,0,n,System::Text::Encoding::GetEncoding(1251));
                return Game::Button(System::IntPtr(dc),raster[3],raster[4],*(int*)0x61fa68!=0,
                    btn[5],btn[6],btn[7],btn[8],label,((char*)btn)[4]!=0)?1:0;
            }finally{surface->ReleaseDC(dc);}
        }catch(System::Exception^ e){Game::Log(e->Message);return 0;}
    }
    if(failed || !view || (unsigned)view[0x100/4]>1)return 0;
    int* viewport=(int*)view[0x48/4];
    if(!viewport)return 0;
    int w=viewport[0x910/4], h=viewport[0x914/4];
    if(w<640 || h<480 || w>16384 || h>16384)return 0;
    try {
        if(!draw){
            DWORD pid=0;GetWindowThreadProcessId(GetForegroundWindow(),&pid);
            if(pid!=GetCurrentProcessId())return 0;
            return Game::Input(view[0x5c/4]-w/2,view[0x60/4]-h/2,
                (GetAsyncKeyState(VK_LBUTTON)&0x8000)!=0,(GetAsyncKeyState(VK_ESCAPE)&0x8000)!=0,0);
        }
        char* context=*(char**)0x61af20;
        if(!context)return 0;
        IDirectDrawSurface7* surface=*(IDirectDrawSurface7**)(context+*(int*)0x607580+4);
        HDC dc=nullptr;
        if(!surface || FAILED(surface->GetDC(&dc))){failed=true;Game::Log("No DirectDraw DC");return 0;}
        try {Game::Paint(System::IntPtr(dc),w,h,*(int*)0x61fa68!=0);}
        finally {surface->ReleaseDC(dc);}
    }catch(System::Exception^ e){failed=true;Game::Log(e->Message);}
    return 0;
}
