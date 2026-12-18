// Foundation, Steam 743506. Lead 80..93 selects a page, trail A0..FF a cell.
// ASCII markup and every other language stay on the original code path.
#pragma once
namespace han {
using Byte = unsigned char;
struct Frame { int left,top,w,h; void* raster; };
struct Sheet {
    DWORD pad; Frame *first,*last; DWORD fields[5]; int line,height,spacing;
    DWORD rest[8]; int count; DWORD slots[4];
};
static_assert(sizeof(Sheet)==0x60 && offsetof(Sheet,count)==0x4c);
struct Text { DWORD pad; Byte* data; unsigned size,capacity; };
using Load=Sheet*(__thiscall*)(Sheet*,void*,int);
static Load load;
static Sheet pages[4][20]{};
static bool ready=false;
static Byte joins[1920][240]{};
static int indexOf(const Byte* s){return (s[0]-128)*96+s[1]-160;}
static bool joined(int a,int b){return joins[a][b/8] & (1<<(b%8));}
static wchar_t boundaries[MAX_PATH];
static unsigned limit=0;
static bool pair(const Byte* s) {
    return s[0]>=128 && s[0]<148 && s[1]>=160 && (s[0]-128)*96u+s[1]-160<limit;
}
static bool styled=false;
static DWORD fontBase;
static int style(Sheet* font) {
    // At 435C62 self is FNT004. The four regular sheets precede it in UI preload.
    DWORD offset=DWORD(font)-fontBase;
    if(styled && offset<4*sizeof(Sheet) && offset%sizeof(Sheet)==0)return offset/sizeof(Sheet);
    return font->first && font->first->h>20 ? 1:0;
}
static int step(Sheet* font){return style(font)==1?20:16;}
static Sheet* __fastcall initialize(Sheet* self,void*,void* desc,int flag) {
    fontBase=DWORD(self)-4*sizeof(Sheet);
    auto result=load(self,desc,flag);
    if(ready)return result;
    for(int k=0;k<(styled?4:2);k++)for(unsigned i=0;i<(limit+95)/96;i++){
        char t[12],m[12];
        const char mode=DWORD(load)==0x640310?'h':'s';
        sprintf_s(t,"c%c%d%03ut",mode,k,i);
        sprintf_s(m,"c%c%d%03um",mode,k,i);
        DWORD args[16]{};
        ((void*(__thiscall*)(void*,const char*,const char*))0x432b24)(args,t,m);
        Sheet& page=pages[k][i];
        load(&page,args,flag);
        ((void(__thiscall*)(void*))0x432776)(args);
        if(page.count!=96)return result;
    }
    // Optional Chinese word and punctuation boundaries, generated offline.
    if(auto in=_wfopen(boundaries,L"rb")){
        unsigned short ids[2];
        for(unsigned n=0;n<65536 && fread(ids,sizeof(ids),1,in)==1;n++){
            if(ids[0]<limit && ids[1]<limit)joins[ids[0]][ids[1]/8]|=1<<(ids[1]%8);
        }
        fclose(in);
    }
    ready=true;
    return result;
}
static int __stdcall draw(Sheet* font,const Byte* s,int x,int y){
    if(!ready || !pair(s))return 0;
    Sheet& page=pages[style(font)][*s-128];
    int cell=s[1]-160;
    const int dy=font->first ? (font->first->h-page.first[cell].h)/2 : 0;
    ((void(__thiscall*)(Sheet*,int,int,int))0x55d5b1)(&page,cell,x,y+dy);
    return step(font);
}
__declspec(naked) static void paint(){
    __asm {
        cmp byte ptr [ebp-1],0
        jne normal
        mov eax,[ebp+8]
        add eax,ebx
        cmp byte ptr [eax],80h
        jb normal
        mov ecx,[ebp+10h]
        sub ecx,[ebp-14h]
        push ecx
        push edi
        push eax
        push esi
        call draw
        test eax,eax
        jz normal
        add edi,eax
        inc ebx
        push 055d8fbh
        ret
    normal:
        cmp byte ptr [ebp+14h],0
        jne rich
        push 055d68fh
        ret
    rich:
        push 055d6beh
        ret
    }
}
static int __stdcall width(Sheet* font,const Byte* s){
    return ready && pair(s) ? step(font):0;
}
__declspec(naked) static void measure(){
    __asm {
        push eax
        push edx
        lea ecx,[edi+edx]
        push ecx
        push esi
        call width
        mov ecx,eax
        pop edx
        pop eax
        test ecx,ecx
        jz normal
        add [ebp+8],ecx
        inc edx
        push 055d647h
        ret
    normal:
        movzx ecx,byte ptr [edx+edi]
        sub ecx,20h
        push 055d621h
        ret
    }
}
static bool __fastcall wrap(Sheet* font,void*,Text* str,float maxWidth){
    if(!ready || !str || !str->data || str->size>65535 || !(maxWidth>0))return false;
    Byte* p=str->data;
    unsigned n=str->size;
    bool found=false;
    for(unsigned i=0;i+1<n;i++)if(pair(p+i)){found=true;break;}
    if(!found)return false;
    std::string out;
    int x=0;
    auto active=font;
    for(unsigned i=0;i<n;){
        unsigned start=i;
        int advance=0;
        Byte c=p[i++];
        if(c=='\n'||c=='~'){x=0;}
        else if(c=='{'){
            unsigned slot=0;
            if(i<n && p[i]>='0'&&p[i]<='9')slot=p[i++]-'0';
            auto fonts=reinterpret_cast<Sheet**>(font->slots[1]);
            auto end=reinterpret_cast<Sheet**>(font->slots[2]);
            Sheet* alt=fonts && end>fonts && unsigned(end-fonts)>slot ? fonts[slot]:nullptr;
            if(i<n && p[i]=='*'){i++; if(alt)active=alt;}
            else {
                int frame=0;
                while(i<n && p[i]!='}'){
                    if(p[i]>='0'&&p[i]<='9'&&frame<1000)frame=frame*10+p[i]-'0';
                    ++i;
                }
                if(i<n)i++;
                if(alt && frame<alt->count)advance=alt->first[frame].w;
            }
        }
        else if(c=='}')active=font;
        else if(i<n && pair(p+start)){advance=step(active);i++;}
        else if(c>=32 && c-32<active->count)advance=active->first[c-32].w+active->spacing;
        int needed=advance;
        if(i==start+2 && pair(p+start)){
            for(unsigned j=i;j+1<n && pair(p+j) && j<i+16;j+=2){
                if(!joined(indexOf(p+j-2),indexOf(p+j)))break;
                needed+=advance;
            }
            if(needed>maxWidth)needed=advance;
        }
        if(advance>0 && x>0 && x+needed>maxWidth){out+='\n';x=0;}
        out.append((const char*)p+start,i-start);
        x+=advance;
    }
    if(out.size()!=n)((void*(__thiscall*)(Text*,const char*,unsigned))0x401267)(str,out.data(),unsigned(out.size()));
    return true;
}
__declspec(naked) static void linebreak(){
    __asm {
        push ecx
        push [esp+0ch]
        push [esp+0ch]
        call wrap
        pop ecx
        test al,al
        jz original
        ret 8
    original:
        mov eax,05a137ch
        push 055d917h
        ret
    }
}
static void install(){
    auto exe=(BYTE*)GetModuleHandleW(nullptr);
    if(DWORD(exe)!=0x400000)return;
    auto nt=(IMAGE_NT_HEADERS*)(exe+((IMAGE_DOS_HEADER*)exe)->e_lfanew);
    if(nt->FileHeader.TimeDateStamp!=0x3f35fb8a || nt->OptionalHeader.SizeOfImage<0x211000)return;
    wchar_t file[MAX_PATH];
    if(!GetModuleFileNameW(nullptr,file,MAX_PATH))return;
    wchar_t* name=wcsrchr(file,L'\\');
    if(!name || name-file>MAX_PATH-72)return;
    auto read=[&](const wchar_t* relative,void* data,DWORD count){
        wcscpy_s(name+1,MAX_PATH-1-(name-file),relative);
        auto h=CreateFileW(file,GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
        if(h==INVALID_HANDLE_VALUE)return false;
        DWORD got=0;
        bool ok=ReadFile(h,data,count,&got,nullptr)&&got==count;
        CloseHandle(h);return ok;
    };
    char language[8]{},head[8]{};
    if(!read(L"..\\Configs\\Localization\\interface.txt",language,7)||memcmp(language,"zh-hans",7) ||
       !read(L"..\\Configs\\Localization\\zh-hans\\atlas.bin",head,8)||memcmp(head,"ZH01",4))return;
    memcpy(&limit,head+4,4);
    if(!limit || limit>1920)return;
    DWORD addr=0x435c62;
    if(*(Byte*)addr!=0xe8)return;
    load=Load(addr+5+*(DWORD*)(addr+1));
    if(DWORD(load)!=0x55d248 && DWORD(load)!=0x640310)return;
    Byte marker[4];
    styled=read(L"..\\Configs\\Localization\\zh-hans\\styles.bin",marker,4)&&!memcmp(marker,"ZHS1",4);
    for(int k=0;k<(styled?4:2);k++)for(unsigned i=0;i<(limit+95)/96;i++)for(auto suffix:{L't',L'm'}){
        wchar_t rel[64];Byte bmp[54];
        swprintf_s(rel,L"..\\Resources\\Bitmaps\\c%c%d%03u%c.bmp",DWORD(load)==0x640310?L'h':L's',k,i,suffix);
        if(!read(rel,bmp,54)||memcmp(bmp,"BM",2))return;
    }
    wcscpy_s(name+1,MAX_PATH-1-(name-file),L"..\\Configs\\Localization\\zh-hans\\joins.bin");
    wcscpy_s(boundaries,file);
    struct Site{DWORD address,fn;int length;const char* before;};
    Site sites[]={{0x55d689,DWORD(paint),6,"\x80\x7d\x14\x00\x75\x2f"},
                  {0x55d61a,DWORD(measure),7,"\x0f\xb6\x0c\x3a\x83\xe9\x20"},
                  {0x55d912,DWORD(linebreak),5,"\xb8\x7c\x13\x5a\x00"},
                  {addr,DWORD(initialize),5,nullptr}};
    for(auto& site:sites)if(site.before&&memcmp((void*)site.address,site.before,site.length))return;
    DWORD saved[4],unused;int held=0;
    for(auto& s:sites){
        if(!VirtualProtect((void*)s.address,s.length,PAGE_EXECUTE_READWRITE,&saved[held]))break;
        held++;
    }
    if(held==4)for(auto& s:sites){
        auto code=(BYTE*)s.address;
        code[0]=s.address==addr?0xe8:0xe9;
        DWORD delta=s.fn-s.address-5;
        memcpy(code+1,&delta,4);
        memset(code+5,0x90,s.length-5);
        FlushInstructionCache(GetCurrentProcess(),code,s.length);
    }
    while(held){auto& s=sites[--held];VirtualProtect((void*)s.address,s.length,saved[held],&unused);}
}
}
