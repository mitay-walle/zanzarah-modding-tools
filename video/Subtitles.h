#pragma once
#include <string>
#include <vector>
#include <algorithm>
#pragma comment(lib,"gdi32.lib")
#pragma comment(lib,"user32.lib")

// Single active DirectDraw movie. Profile compilation validates and normalizes UTF-8 SRT.
namespace Subtitles {
struct Cue { unsigned from,to; std::wstring text; };
static std::vector<Cue> cues;
static const void* owner;
static const Cue* current;
static void close(const void* movie){
    if(movie==owner){owner=nullptr;current=nullptr;cues.clear();}
}
static void load(const void* movie,const char* file) noexcept {
    close(owner);
    if(!file || strlen(file)>=MAX_PATH-1)return;
    const auto ext=strrchr(file,'.');
    if(!ext || _stricmp(ext,".bik"))return;
    char path[MAX_PATH]={};
    memcpy(path,file,ext-file);strcat_s(path,".zsub");
    FILE* raw=nullptr;
    if(fopen_s(&raw,path,"rb"))return;
    std::unique_ptr<FILE,decltype(&fclose)> input(raw,fclose);
    try{
        char line[1024];
        std::vector<Cue> pending;
        unsigned last=0;
        while(fgets(line,sizeof line,raw)){
            unsigned a,b;int pos=0;
            if(ftell(raw)>524288 || pending.size()>=10000 || !strchr(line,'\n') ||
               sscanf_s(line,"%9u\t%9u\t",&a,&b)!=2 || a<last || b<=a)return;
            const char* p=strchr(line,'\t');
            if(!p || !(p=strchr(p+1,'\t')))return;
            ++p;pos=int(strcspn(p,"\r\n"));
            wchar_t label[241];
            int len=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,p,pos,label,240);
            if(!len)return;
            pending.push_back({a,b,std::wstring(label,len)});last=b;
        }
        if(!ferror(raw)){owner=movie;cues.swap(pending);}
    }catch(...){close(owner);}
}
static void select(const void* movie,unsigned frame){
    current=nullptr;
    if(movie!=owner || !frame || cues.empty())return;
    unsigned ms=(frame-1)*40; // All eight supported clips run at 25 fps.
    auto it=std::lower_bound(cues.begin(),cues.end(),ms,[](const Cue& c,unsigned t){return c.to<=t;});
    if(it!=cues.end() && it->from<=ms)current=&*it;
}
static void draw(IDirectDrawSurface7* surface,RECT area){
    if(!current)return;
    HDC dc=nullptr;
    if(FAILED(surface->GetDC(&dc)))return;
    int saved=SaveDC(dc);
    if(saved){
        int size=max(15L,(area.bottom-area.top)/24);
        HFONT font=CreateFontW(-size,0,0,0,FW_BOLD,FALSE,FALSE,FALSE,DEFAULT_CHARSET,0,0,ANTIALIASED_QUALITY,0,L"Segoe UI");
        if(font)SelectObject(dc,font);
        SetTextColor(dc,RGB(255,255,255));SetBkColor(dc,RGB(0,0,0));SetBkMode(dc,OPAQUE);
        RECT box={area.left+size,area.top,area.right-size,area.bottom-size};
        unsigned flags=DT_CENTER|DT_WORDBREAK|DT_NOPREFIX;
        RECT measure=box;
        int h=DrawTextW(dc,current->text.c_str(),-1,&measure,flags|DT_CALCRECT);
        box.top=max(box.top,box.bottom-h);
        DrawTextW(dc,current->text.c_str(),-1,&box,flags);
        RestoreDC(dc,saved);
        if(font)DeleteObject(font);
    }
    surface->ReleaseDC(dc);
}
}
