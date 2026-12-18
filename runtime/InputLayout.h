// The native tutorial owns the modal and page transitions. Only redraw when
// the size or active page changes. Foundation's managed view uses ZanUI.
#pragma comment(lib,"gdi32.lib")
extern "C" __declspec(dllimport) int __cdecl ZanInputLayout(HDC,float,int,const char**,char*);
namespace guide {
constexpr Context contexts[]={Play,Combat,Menu,Dialogue};
int pageCount(){return modern?4:3;}
const char* description(Context c,int slot){
    if(slot<0)return c==Play?(slot==-1?"move":"camera"):c==Combat?(slot==-1?"move":"aim"):
        c==Dialogue?(slot==-1?"select":"none"):slot==-1?"focus":"pointer";
    Action action=map[c][slot];
    if(c==Combat&&modern&&action==Back)return "pause";
    if(c==Menu){
        if(slot>=SDL_GAMEPAD_BUTTON_DPAD_UP&&slot<=SDL_GAMEPAD_BUTTON_DPAD_RIGHT&&action==None)return "focus";
        if(action==Click)return "drag";
    }
    if(c==Dialogue){
        if(action==Up)return "replyUp";
        if(action==Down)return "replyDown";
        if(action==Skip)return "holdSkip";
    }
    if((c==Menu||c==Dialogue)&&action==Back)return "cancel";
    return names[action];
}
bool display(int page){
    char* context=*(char**)0x61af20;
    int* raster=*(int**)0x607580;
    if(!context||!raster)return false;
    auto surface=*(IDirectDrawSurface7**)(context+(int)raster+4);
    int w=raster[3],h=raster[4];
    if(w<640||h<480||w>16384||h>16384)return false;
    HDC dc=nullptr;
    if(!surface||FAILED(surface->GetDC(&dc)))return false;
    static HBITMAP pages[_countof(contexts)];
    static int width,height;
    if(page<0||page>=pageCount()){surface->ReleaseDC(dc);return false;}
    float scale=std::min(w/816.f,h/480.f);
    int cw=int(800*scale),ch=int(456*scale);
    HDC mem=CreateCompatibleDC(dc);
    if(cw!=width||ch!=height){
        for(auto& image:pages){
            if(image)DeleteObject(image);
            image=nullptr;
        }
        width=cw;height=ch;
    }
    auto& cache=pages[page];
    bool fresh=!cache;
    if(fresh)cache=CreateCompatibleBitmap(dc,cw,ch);
    bool ok=false;
    if(mem&&cache){
        auto old=SelectObject(mem,cache);
        bool rendered=!fresh;
        if(fresh){
            const int ids[]={-1,7,LT,9,11,14,12,13,4,-2,8,RT,10,0,1,2,3,6};
            const char* labels[19]{};
            for(int i=0;i<18;i++)labels[i]=description(contexts[page],ids[i]);
            labels[18]=modern?"dialogue":nullptr;
            char result[96]{};
            rendered=ZanInputLayout(mem,scale,page,labels,result)!=0;
            log(result);
        }
        static int previous=-1;
        if(rendered && (fresh||previous!=page||!guideFrames)){
            char line[100];sprintf_s(line,"layout page=%d surface=%dx%d panel=%dx%d",page,w,h,cw,ch);log(line);
            previous=page;
        }
        ok=rendered && BitBlt(dc,(w-cw)/2,(h-ch)/2,cw,ch,mem,0,0,SRCCOPY)!=0;
        SelectObject(mem,old);
    }
    if(mem)DeleteDC(mem);
    surface->ReleaseDC(dc);
    return ok;
}
void __fastcall update(int* help,void*,void* elapsed){
    int previous=*help;
    reinterpret_cast<void(__thiscall*)(int*,void*)>(0x447da5)(help,elapsed);
    // Stock help wraps left from page zero to its fifth page.
    if(guideFrames && *help>=pageCount())*help=previous==0?pageCount()-1:0;
}
void __fastcall draw(int* help,void*){
    static bool enabled=GetFileAttributesW((std::wstring(systemDir)+L"\\..\\Configs\\ZanUI\\Gamepad.json").c_str())!=INVALID_FILE_ATTRIBUTES
        && SUCCEEDED(__HrLoadAllImportsForDll("ZanInputUI.dll"));
    if(enabled){
        if(!guideFrames)*help=0;
        if(display(*help)){guideFrames=3;return;}
        enabled=false;log("layout surface unavailable");
    }
    reinterpret_cast<void(__thiscall*)(int*)>(0x447e95)(help);
}
}
