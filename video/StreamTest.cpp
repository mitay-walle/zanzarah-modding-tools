// Exercise the wrapper's actual open/close paths without patching a game process.
#include "ZZVideo.cpp"
#include <cassert>
#include <cstdlib>

int main(int argc,char** argv) {
    if(argc!=7) return 1;
    codec=LoadLibraryA(argv[1]);
    localizedCodec=atoi(argv[2])!=0;
    assert(codec);
    auto open=(OpenMovie)original("_BinkOpen@8");
    auto track=(void*(__stdcall*)(Movie*,int))original("_BinkOpenTrack@8");
    auto samples=(U(__stdcall*)(void*,void*))original("_BinkGetTrackData@8");
    auto end=(void(__stdcall*)(void*))original("_BinkCloseTrack@4");
    assert(open && track && samples && end);
    auto active=ZanVideoStateV1(TRUE), idle=ZanVideoStateV1(FALSE);
    assert(active && idle && !SetEvent(active));
    assert(WaitForSingleObject(active,0)==WAIT_TIMEOUT && WaitForSingleObject(idle,0)==WAIT_OBJECT_0);
    playback().start();playback().start();playback().stop();
    assert(WaitForSingleObject(active,0)==WAIT_OBJECT_0);
    playback().stop();
    for(int pass=0;pass<2;pass++) {
        const char* file=argv[3];
        char hd[MAX_PATH]={};
        Movie* m=openStreams(open,file,0,hd);
        assert(m && m->width==atoi(argv[4]) && m->frame==1);
        playback().start();
        assert(WaitForSingleObject(active,0)==WAIT_OBJECT_0 && WaitForSingleObject(idle,0)==WAIT_TIMEOUT);
        assert(retained.size()==atoi(argv[5]));
        void* t=track(m,0);
        assert(t);
        std::vector<unsigned char> audio(1024*1024);
        U total=0;
        U frames=pass?m->count:3;
        for(U i=1;i<=frames;i++) {
            assert(m->frame==i);
            total+=samples(t,audio.data());
            BinkDoFrame(m);
            if(i<frames) BinkNextFrame(m);
        }
        assert(total>0);
        if(pass) {
            printf("%s %lux%lu frames=%lu samples(bytes)=%lu\n",file,m->width,m->height,frames,total);
            if(retained.count(m)) {
                auto& b=retained.at(m);
                auto n=Audio::read(b.data()+4)+8;
                FILE* f=nullptr;
                assert(!fopen_s(&f,argv[6],"wb"));
                assert(fwrite(b.data(),1,n,f)==n);
                fclose(f);
            }
        }
        end(t);
        BinkClose(m);
        assert(WaitForSingleObject(active,0)==WAIT_TIMEOUT && WaitForSingleObject(idle,0)==WAIT_OBJECT_0);
        assert(retained.empty());
    }
    CloseHandle(active); CloseHandle(idle);
}
