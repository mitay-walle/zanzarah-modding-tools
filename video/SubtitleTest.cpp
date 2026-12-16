#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <memory>
#include <cassert>
struct TestSurface {
    HDC dc=CreateCompatibleDC(nullptr);
    DWORD* pixels=nullptr;
    HBITMAP image;
    HGDIOBJ old;
    int w,h;
    TestSurface(int width,int height):w(width),h(height){
        BITMAPINFO b={};
        b.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
        b.bmiHeader.biWidth=w;b.bmiHeader.biHeight=-h;
        b.bmiHeader.biBitCount=32;b.bmiHeader.biPlanes=1;
        image=CreateDIBSection(dc,&b,DIB_RGB_COLORS,(void**)&pixels,nullptr,0);
        assert(image && pixels);old=SelectObject(dc,image);
    }
    HRESULT GetDC(HDC* out){*out=dc;return S_OK;}
    HRESULT ReleaseDC(HDC){GdiFlush();return S_OK;}
    ~TestSurface(){SelectObject(dc,old);DeleteObject(image);DeleteDC(dc);}
};
using IDirectDrawSurface7=TestSurface;
#include "Subtitles.h"
int main(int argc,char** argv){
    assert(argc==2);
    int total=0;
    TestSurface small(640,480),large(2560,1440);
    for(int i=0;i<7;++i){
        char file[MAX_PATH];
        sprintf_s(file,"%s\\_v00%d.bik",argv[1],i);
        Subtitles::load(&i,file);
        assert(Subtitles::owner==&i && !Subtitles::cues.empty());
        for(auto& c:Subtitles::cues){
            assert(!c.text.empty());
            Subtitles::select(&i,1+(c.from+39)/40);
            assert(Subtitles::current==&c);
            for(auto* s:{&small,&large}){
                auto length=s->w*s->h;
                std::fill_n(s->pixels,length,0);
                Subtitles::draw(s,{0,0,s->w,s->h});
                assert(std::any_of(s->pixels+length/2,s->pixels+length,[](DWORD px){return (px&255)>128;}));
                assert(std::all_of(s->pixels,s->pixels+length/2,[](DWORD px){return px==0;}));
            }
            Subtitles::select(&i,1+(c.to+39)/40);
            assert(Subtitles::current!=&c);
            ++total;
        }
        Subtitles::close(&i);
        assert(!Subtitles::current && Subtitles::cues.empty());
    }
    printf("%d subtitle intervals checked\n",total);
}
