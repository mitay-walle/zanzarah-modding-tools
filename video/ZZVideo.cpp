// ZanZarah Steam 1.010, Win32. Movie dimensions and blit changes are process-local.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <ddraw.h>
#include "AllVideos/MovieAudio.h"
#include <memory>
#include <map>

#include <cstdio>
#include <cstdint>
#include <cstring>
#include <cstdarg>
#include <cwchar>
#include "Subtitles.h"
using U = unsigned long;
struct Movie { U width, height, count, frame; };
static HMODULE codec;
static bool localizedCodec;
// Keep memory-backed movies alive through the decoder's BinkClose call.
static std::map<Movie*,Audio::Bytes> retained;
static U width=640,height=480;
// Consumers receive wait-only handles. No callbacks or third-party code run on the decoder thread.
struct Playback {
    HANDLE playing=CreateEventW(nullptr,TRUE,FALSE,nullptr);
    HANDLE idle=CreateEventW(nullptr,TRUE,TRUE,nullptr);
    unsigned count=0;
    ~Playback(){if(playing) CloseHandle(playing); if(idle) CloseHandle(idle);}
    void start(){
        if(count++==0){ResetEvent(idle);SetEvent(playing);}
    }
    void stop(){
        if(count && --count==0){ResetEvent(playing);SetEvent(idle);}
    }
};
static Playback& playback(){static Playback state;return state;}
extern "C" __declspec(dllexport) HANDLE __stdcall ZanVideoStateV1(BOOL playing){
    auto& p=playback();
    HANDLE copy=nullptr,process=GetCurrentProcess();
    if(!p.playing || !p.idle || !DuplicateHandle(process,playing?p.playing:p.idle,process,&copy,SYNCHRONIZE,FALSE,0))
        return nullptr;
    return copy;
}
static bool enabled(const wchar_t* name){
    wchar_t file[MAX_PATH];
    DWORD n=GetModuleFileNameW(nullptr,file,MAX_PATH);
    if(!n || n>=MAX_PATH)return true;
    auto slash=wcsrchr(file,L'\\');
    if(!slash)return true;
    *slash=0;
    if(wcscat_s(file,L"\\..\\Configs\\mod.video.") || wcscat_s(file,name) || wcscat_s(file,L".cfg"))return true;
    FILE* f=nullptr;
    if(_wfopen_s(&f,file,L"rb"))return true;
    const bool off=fgetc(f)=='0' && fgetc(f)==EOF;
    fclose(f);
    return !off;
}
static void logLine(const char* fmt,...) {
    FILE* f=nullptr;
    if(fopen_s(&f,"ZZVideo.log","a") || !f) return;
    SYSTEMTIME t; GetLocalTime(&t);
    fprintf(f,"%02d:%02d:%02d pid=%lu ",t.wHour,t.wMinute,t.wSecond,GetCurrentProcessId());
    va_list ap; va_start(ap,fmt); vfprintf(f,fmt,ap); va_end(ap);
    fputc('\n',f); fclose(f);
}
static FARPROC original(const char* symbol) {
    if(!codec) {
        wchar_t path[MAX_PATH];
        DWORD n=GetModuleFileNameW(nullptr,path,MAX_PATH);
        if(!n || n>=MAX_PATH) return nullptr;
        auto name=wcsrchr(path,L'\\');
        if(!name || _wcsicmp(name+1,L"zanthp.exe")!=0) return nullptr;
        *++name=0;
        // A compatible external dub can supply a newer decoder for DCT audio.
        if(wcscat_s(path,L"ZZBinkLocalized.dll")) return nullptr;
        localizedCodec=GetFileAttributesW(path)!=INVALID_FILE_ATTRIBUTES;
        if(!localizedCodec) {
            *name=0;
            if(wcscat_s(path,L"binkw32.dll.vortex_backup")) return nullptr;
        }
        // Vortex preserves the displaced game DLL beside the deployed wrapper.
        if(GetFileAttributesW(path)==INVALID_FILE_ATTRIBUTES) {
            *name=0;
            if(wcscat_s(path,L"ZZBinkOriginal.dll")) return nullptr;
        }
        codec=LoadLibraryW(path);
        if(!codec) { logLine("Missing original codec, error %lu",GetLastError()); return nullptr; }
    }
    return GetProcAddress(codec,symbol);
}
static bool reportBlit;
static HRESULT WINAPI movieBlit(IDirectDrawSurface7* dst,RECT* dr,IDirectDrawSurface7* src,RECT* sr,DWORD flags,DDBLTFX* fx) {
    DDSURFACEDESC2 out={}; out.dwSize=sizeof out;
    if(dr || sr || !src || FAILED(dst->GetSurfaceDesc(&out)) || !out.dwWidth || !out.dwHeight)
        return dst->Blt(dr,src,sr,flags,fx);
    LONG w=out.dwWidth,h=out.dwHeight, sw=width,sh=height;
    // The original movies are letterboxed. Trim only encoded padding needed to fit.
    LONG pad=0;
    if(sw*3==sh*4 && w*sh>h*sw)
        pad=min(sh/8,(sh-MulDiv(sw,h,w))/2);
    RECT from={0,pad,sw,sh-pad};
    sh-=2*pad;
    LONG dw=min(w,MulDiv(h,sw,sh)),dh=min(h,MulDiv(w,sh,sw));
    LONG x=(w-dw)/2,y=(h-dh)/2;
    RECT to={x,y,x+dw,y+dh};
    if(dw!=w || dh!=h) {
        DDBLTFX fill={}; fill.dwSize=sizeof fill;
        dst->Blt(nullptr,nullptr,nullptr,DDBLT_COLORFILL|DDBLT_WAIT,&fill);
    }
    HRESULT hr=dst->Blt(&to,src,&from,flags,fx);
    if(SUCCEEDED(hr)) Subtitles::draw(dst,to);
    if(reportBlit) {
        logLine("aspect source=%ldx%ld pad=%ld target=%ldx%ld screen=%ldx%ld hr=%08lx",sw,sh,pad,dw,dh,w,h,hr);
        reportBlit=false;
    }
    return hr;
}
static bool configureBlit(BYTE* base) {
    static bool installed=false;
    reportBlit=true;
    if(installed) return true;
    BYTE* call=base+0x164e03;
    const BYTE expected[]={0x8b,7,0x53,0x57,0xff,0x50,0x14};
    if(memcmp(call,expected,7)) return false;
    BYTE replacement[]={0x53,0x57,0xe8,0,0,0,0};
    DWORD distance=(DWORD)&movieBlit-(DWORD)(call+7);
    memcpy(replacement+3,&distance,4);
    DWORD old,tmp;
    if(!VirtualProtect(call,7,PAGE_READWRITE,&old)) return false;
    memcpy(call,replacement,7);
    VirtualProtect(call,7,old,&tmp);
    FlushInstructionCache(GetCurrentProcess(),call,7);
    installed=true;
    return true;
}
static bool supportedLayout(const IMAGE_NT_HEADERS32* nt) {
    if(nt->FileHeader.TimeDateStamp!=1060502410)return false;
    const unsigned count=nt->FileHeader.NumberOfSections;
    unsigned end=0x240000, i=6;
    auto sections=IMAGE_FIRST_SECTION(nt);
    auto matches=[&](const char* name,unsigned size){
        if(i>=count || memcmp(sections[i].Name,name,8) ||
           sections[i].VirtualAddress!=end || sections[i].Misc.VirtualSize!=size)return false;
        end+=size; ++i; return true;
    };
    matches(".fovfix",0x1000);
    if(i<count && (!matches(".zdraw\0",0x242000-end) || !matches(".zrows\0",0x1880000)))return false;
    return count==i && nt->OptionalHeader.SizeOfImage==end;
}
static bool surfaceSize(U w,U h) {

    if(!w || !h || w>4096 || h>4096) return false;
    auto base=(BYTE*)GetModuleHandleW(nullptr);
    auto nt=(IMAGE_NT_HEADERS32*)(base+((IMAGE_DOS_HEADER*)base)->e_lfanew);
    if(!supportedLayout(nt))return false;
    auto code=base+0x164ca1;
    BYTE expected[]={0xc7,0x40,8,0,0,0,0,0x8b,0x46,0x58,0x53,0x8d,0x56,0x54,0xc7,0x40,12,0,0,0,0};
    memcpy(expected+3,&height,4); memcpy(expected+17,&width,4);
    if(memcmp(code,expected,sizeof expected)) return false;
    if(!configureBlit(base)) return false;
    if(w==width && h==height) return true;
    DWORD old,unused;
    if(!VirtualProtect(code,sizeof expected,PAGE_READWRITE,&old)) return false;
    memcpy(code+3,&h,4); memcpy(code+17,&w,4);
    if(!VirtualProtect(code,sizeof expected,old,&unused)) TerminateProcess(GetCurrentProcess(),ERROR_INVALID_ACCESS);
    FlushInstructionCache(GetCurrentProcess(),code,sizeof expected);
    width=w; height=h;
    return true;
}
#define API extern "C" __declspec(dllexport) U __stdcall
#define PASS(name,bytes,args,params) API name args { static auto fn=reinterpret_cast<decltype(&name)>(original("_" #name "@" #bytes)); return fn?fn params:0; }
PASS(BinkSetSoundSystem,8,(U a,U b),(a,b))
PASS(BinkOpenMiles,4,(U a),(a))
PASS(BinkSetFrameRate,8,(U a,U b),(a,b))
// Steam game.cfg stores the effects and music sliders separately.
// Leave the decoder under game control for unknown config layouts.
static U soundLimit(){
    wchar_t file[MAX_PATH];
    DWORD n=GetModuleFileNameW(nullptr,file,MAX_PATH);
    if(!n || n>=MAX_PATH)return MAXDWORD;
    auto slash=wcsrchr(file,L'\\');
    if(!slash)return MAXDWORD;
    *slash=0;
    if(wcscat_s(file,L"\\..\\Configs\\game.cfg"))return MAXDWORD;
    FILE* f=nullptr;
    if(_wfopen_s(&f,file,L"rb"))return MAXDWORD;
    BYTE header[75];
    auto bytes=fread(header,1,sizeof header,f);
    fclose(f);
    if(bytes!=sizeof header || memcmp(header+62,"[ConfigInput]",13))return MAXDWORD;
    U size,level;
    memcpy(&size,header,4);
    memcpy(&level,header+28,4);
    return size==36 && level<=100 ? level*65536/100 : MAXDWORD;
}
static std::map<Movie*,U> limits;
API BinkSetVolume(Movie* movie,U track,U requested){
    static auto fn=reinterpret_cast<decltype(&BinkSetVolume)>(original("_BinkSetVolume@12"));
    auto it=limits.find(movie);
    U level=it==limits.end()?requested:min(requested,it->second);
    logLine("volume track=%lu requested=%lu applied=%lu",track,requested,level);
    return fn?fn(movie,track,level):0;
}
static void configureAudio(Movie* movie){
    U limit=soundLimit();
    if(limit==MAXDWORD)return;
    limits.emplace(movie,limit);
    // Keep the audio clock running. Disabling it stalls playback on frame one.
    logLine("cutscene volume limit=%lu",limit);
    BinkSetVolume(movie,0,limit);
}
PASS(BinkNextFrame,4,(Movie* m),(m))
PASS(BinkWait,4,(Movie* m),(m))
PASS(BinkDDSurfaceType,4,(U surface),(surface))
PASS(BinkDoFrame,4,(Movie* m),(m))
static U closeStream(Movie* m) {
    using Close=U (__stdcall*)(Movie*);
    static auto fn=reinterpret_cast<Close>(original("_BinkClose@4"));

    if(m) logLine("close frame %lu/%lu",m->frame,m->count);
    U status=fn?fn(m):0;
    retained.erase(m);
    limits.erase(m);
    return status;
}
API BinkClose(Movie* m) {
    Subtitles::close(m);
    U status=closeStream(m);
    if(m)playback().stop();
    return status;
}
using OpenMovie=Movie* (__stdcall*)(const char*,U);
static Movie* openStreams(OpenMovie fn,const char*& file,U flags,char (&hd)[MAX_PATH]) {
    if(!fn || !file) return nullptr;
    char track[MAX_PATH]={};
    const size_t len=strlen(file);
    if(len>4 && len+3<MAX_PATH && !_stricmp(file+len-4,".bik")) {
        memcpy(hd,file,len-4);
        strcpy_s(hd+len-4,sizeof hd-len+4,".hd.bik");
        memcpy(track,file,len-4);
        strcpy_s(track+len-4,sizeof track-len+4,".zza");
    }
    const bool haveHD=*hd && enabled(L"hd") && GetFileAttributesA(hd)!=INVALID_FILE_ATTRIBUTES;
    bool haveDub=*track && enabled(L"dub") && GetFileAttributesA(track)!=INVALID_FILE_ATTRIBUTES;
    if(haveDub && !localizedCodec){
        // The retail codec can decode the Ukrainian track with the game's audio format.
        Audio::Bink audio(track),stock(file);
        haveDub=audio.valid(true) && stock.valid() && !memcmp(audio.p+44,stock.p+44,12);
    }
    Movie* m=nullptr;
    auto combine=[&](const char* sound,const char* picture,bool trackOnly)->Movie* {
        Audio::Bytes buffer;
        auto choice=Audio::select(sound,picture,buffer,trackOnly);
        if(choice==Audio::Choice::SameAudio) return fn(picture,flags);
        if(choice!=Audio::Choice::Localized) return nullptr;
        constexpr U fromMemory=0x04000000;
        auto movie=fn(reinterpret_cast<const char*>(buffer.data()),flags|fromMemory);
        if(movie) {
            try { retained.emplace(movie,std::move(buffer)); }
            catch(...) { closeStream(movie); throw; }
            logLine("audio %s + picture %s",sound,picture);
        }
        return movie;
    };
    try {
        if(haveDub) {
            if(haveHD) m=combine(track,hd,true);
            if(m) file=hd;
            else m=combine(track,file,true);
            if(!m) logLine("incompatible track %s, using game audio",track);
        }
        if(!m && haveHD) {
            m=combine(file,hd,false);
            if(m) file=hd;
        }
    } catch(...) { logLine("movie allocation failed, keeping original movie"); }
    if(!m && fn) m=fn(file,flags);
    return m;
}
extern "C" __declspec(dllexport) Movie* __stdcall BinkOpen(const char* file,U flags) {
    static auto fn=reinterpret_cast<decltype(&BinkOpen)>(original("_BinkOpen@8"));
    char hd[MAX_PATH]={};
    const char* originalFile=file;
    Movie* m=openStreams(fn,file,flags,hd);
    if(!m) { logLine("Open failed: %s",file?file:"(null)"); return nullptr; }
    logLine("open %lux%lu frames=%lu %s",m->width,m->height,m->count,file);

    if(!surfaceSize(m->width,m->height)) {
        logLine("unsupported build or dimensions, skipping movie");
        closeStream(m); return nullptr;
    }
    try { configureAudio(m); }
    catch(...) { closeStream(m); return nullptr; }
    if(enabled(L"subtitles"))Subtitles::load(m,originalFile);
    playback().start();
    return m;
}
API BinkCopyToBuffer(Movie* m,void* dest,LONG pitch,U rows,U x,U y,U format) {
    static auto fn=reinterpret_cast<decltype(&BinkCopyToBuffer)>(original("_BinkCopyToBuffer@28"));
    if(!fn || !dest || !m || x || y || width!=m->width || height!=m->height ||
        rows<height || pitch<LONG(width*2)) {
        logLine("rejected destination pitch=%ld rows=%lu",pitch,rows); return 1;
    }
    U result=fn(m,dest,pitch,rows,x,y,format);
    if(!result)Subtitles::select(m,m->frame);
    if(m->frame==1 || m->frame==2 || m->frame==25 || m->frame%125==0 || m->frame==m->count)
        logLine("copy frame=%lu pitch=%ld rows=%lu format=%lu result=%lu",m->frame,pitch,rows,format,result);
    return result;
}

