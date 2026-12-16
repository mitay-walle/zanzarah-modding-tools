#pragma once
#include <windows.h>
#include <cstdint>
#include <cstring>
#include <vector>

// Single-track BIKi with an (N+1)-entry frame index. Frame offsets use bit 0
// for keyframes. Copy audio packets verbatim, including zero-length packets.
namespace Audio {
using Byte=unsigned char;
using Word=uint32_t;
using Bytes=std::vector<Byte>;
inline Word read(const Byte* p) { Word n; memcpy(&n,p,4); return n; }
inline void put(Byte* p,Word n) { memcpy(p,&n,4); }
enum class Choice { Original, SameAudio, Localized };
struct Bink {
    const Byte* p=nullptr;
    Word size=0;
    explicit Bink(const char* path) {
        HANDLE f=CreateFileA(path,GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(f==INVALID_HANDLE_VALUE) return;
        LARGE_INTEGER n{};
        if(GetFileSizeEx(f,&n) && n.QuadPart>=64 && n.QuadPart<=384*1024*1024) {
            HANDLE map=CreateFileMappingW(f,nullptr,PAGE_READONLY,0,0,nullptr);
            if(map) {
                p=static_cast<const Byte*>(MapViewOfFile(map,FILE_MAP_READ,0,0,0));
                if(p) size=Word(n.QuadPart);
                CloseHandle(map);
            }
        }
        CloseHandle(f);
    }
    ~Bink(){if(p)UnmapViewOfFile(p);}
    Bink(const Bink&)=delete;
    Bink& operator=(const Bink&)=delete;
    Word count() const {return read(p+8);}
    Word index(Word i) const {return read(p+56+4*i);}
    Word offset(Word i) const {return index(i)&~1u;}
    Word audio(Word i) const {return read(p+offset(i))+4;}
    bool valid(bool trackOnly=false) const {
        if(!p || memcmp(p,trackOnly?"ZZA1":"BIKi",4) || read(p+4)!=size-8 || read(p+40)!=1 ||
           !count() || count()>100000 || 60+count()*4>size ||
           offset(0)<60+count()*4 || offset(count())!=size) return false;
        for(Word i=0;i<count();++i) {
            Word x=offset(i),end=offset(i+1);
            if(end>size || x>size-4 || end<x+4) return false;
            Word len=read(p+x);
            if(len&1) return false;
            if(trackOnly) {
                if(len!=end-x-4 || (len && len<4)) return false;
            } else if(len>=end-x-4) return false;
        }
        return true;
    }
};
inline Choice select(const char* base,const char* hd,Bytes& result,bool trackOnly=false) {
    Bink a(base),v(hd);
    if(!a.valid(trackOnly) || !v.valid() || memcmp(a.p+28,v.p+28,8)) return Choice::Original;
    // The Ukrainian BIKi movies lead the Steam picture by one frame.
    // Repeat only an independently decodable first picture, never a delta frame.
    const bool lead=a.count()==v.count()+1 && (v.index(0)&1) &&
        (!trackOnly || !memcmp(a.p+44,v.p+44,12));
    if(!lead && a.count()!=v.count()) return Choice::Original;
    const auto picture=[lead](Word i) { return lead && i ? i-1 : i; };
    bool same=!lead && !memcmp(a.p+44,v.p+44,12);
    const Word header=v.offset(0)+(lead?4:0);
    Word total=header,largest=0;
    for(Word i=0;i<a.count();++i) {
        const Word j=picture(i);
        Word audio=a.audio(i),before=v.audio(j);
        Word len=v.offset(j+1)-v.offset(j)-before+audio;
        if(len>largest)largest=len;
        total+=len;
        if(same && (audio!=before || memcmp(a.p+a.offset(i),v.p+v.offset(j),audio))) same=false;
    }
    if(same) return Choice::SameAudio;
    if(total>384*1024*1024) return Choice::Original;
    result.resize(total+4096,0);
    Byte* out=result.data();
    Word pos=header;
    memcpy(out,v.p,44);
    memcpy(out+44,a.p+44,12);
    put(out+4,total-8);
    put(out+8,a.count());
    put(out+12,largest);
    if(lead) put(out+16,a.count());
    for(Word i=0;i<a.count();++i) {
        const Word j=picture(i);
        put(out+56+4*i,pos|(v.index(j)&1));
        Word audio=a.audio(i);
        memcpy(out+pos,a.p+a.offset(i),audio);
        pos+=audio;
        Word start=v.offset(j)+v.audio(j),len=v.offset(j+1)-start;
        memcpy(out+pos,v.p+start,len);
        pos+=len;
    }
    put(out+56+4*a.count(),pos);
    return Choice::Localized;
}
}
