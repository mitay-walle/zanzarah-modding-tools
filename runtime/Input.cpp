// Foundation input service, Steam 743506 x86. Linked into the existing startup
// module. No dependency on playback, an active save or a graphics injector.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define SDL_MAIN_HANDLED
#include <windows.h>
#include <SDL3/SDL.h>
#include <SDL3/SDL_main.h>
#include <ddraw.h>
#include <delayimp.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
#include "InputGraph.h"

namespace input {
enum Context { Play, Menu, Dialogue, Combat, Paused, Guide, ContextCount };
enum Action { None, Jump, Back, Use, Inventory, Sprint, Prev, Next, Spell, Deck,
    Slot1,Slot2,Slot3,Slot4,Slot5, Click,RightClick,WheelUp,WheelDown,Confirm,Skip,
    Up,Down,Reply1,Reply2,Reply3,Reply4,Reply5,Reply6,Reply7,Reply8,Reply9,Cast,Fly,Layout,PreviousTab,NextTab,Count };
const char* names[]={"none","jump","back","use","inventory","sprint","previous","next","spell","deck",
    "slot1","slot2","slot3","slot4","slot5","click","rightclick","wheelup","wheeldown","confirm","skip",
    "up","down","reply1","reply2","reply3","reply4","reply5","reply6","reply7","reply8","reply9","cast","fly","layout","previousTab","nextTab"};
static_assert(sizeof names/sizeof *names==Count);
constexpr int LT=SDL_GAMEPAD_BUTTON_COUNT, RT=LT+1;
Action map[ContextCount][RT+1];
struct Binding { unsigned device,axis,offset; };
Binding bindings[29]={{0,0,200},{0,0,208},{0,0,205},{0,0,203},{},{},{1,0,12},{1,0,14},{1,0,13}};
struct Frame {
    BYTE keys[256]{},buttons[4]{};
    bool skip{};
    void bind(int i){
        auto b=bindings[i];
        if(b.axis)return;
        if(!b.device && b.offset && b.offset<256)keys[b.offset]=128;
        if(b.device==1 && b.offset>=12 && b.offset<16)buttons[b.offset-12]=128;
    }
} frame;
struct Mouse { LONG x,y,wheel; BYTE buttons[4]; };
DWORD menuDelay,menuRepeat,tabDelay,tabRepeat;
DWORD guideFrames,uiFrames,storyFrames,plainFrames,combatFrames;
bool modern,verbose,combatLog;
float combatLook,combatInvert,gyroSpeed;
int surface=-1;
bool gyro;
wchar_t config[MAX_PATH],personal[MAX_PATH],systemDir[MAX_PATH];
float deadzone,look,pointer,touch,invert;
SDL_Gamepad* pad;
bool connected,blocked[RT+1],touching;
Context last;
float tx,ty,remX,remY;
LONG cursorX,cursorY;

void log(const char* msg){
    FILE* f=_wfopen((std::wstring(systemDir)+L"\\ZanInput.log").c_str(),L"a");
    if(f){fprintf(f,"%lu %s\n",GetTickCount(),msg);fclose(f);}
}
int setting(const wchar_t* key,int value,int low,int high){
    int base=GetPrivateProfileIntW(L"Input",key,value,config);
    return std::clamp(int(GetPrivateProfileIntW(L"Input",key,base,personal)),low,high);
}
// Keep the SDL2 profile names for existing personal bindings.
const char* buttonName(int i){
    static const char* keys[]={"a","b","x","y","back","guide","start","leftstick","rightstick",
        "leftshoulder","rightshoulder","dpup","dpdown","dpleft","dpright","misc1",
        "paddle1","paddle2","paddle3","paddle4","touchpad"};
    return i<_countof(keys)?keys[i]:SDL_GetGamepadStringForButton(SDL_GamepadButton(i));
}
// Steam can supply SDL's per-process list of devices mapped to mouse/keys.
// Keep other devices filtered and expose just the Triton wired, BLE and dongle IDs.
std::string nativeSteamList(const char* list,bool allow){
    std::string out;
    while(list&&*list){
        auto end=strchr(list,',');
        std::string item(list,end?size_t(end-list):strlen(list));
        unsigned vendor=0,product=0;
        bool triton=sscanf_s(item.c_str()," %x / %x",&vendor,&product)==2 &&
            vendor==0x28de && product>=0x1302 && product<=0x1305;
        if(!triton && !item.empty()){
            if(!out.empty())out+=',';
            out+=item;
        }
        list=end?end+1:nullptr;
    }
    if(allow){
        if(!out.empty())out+=',';
        out+="0x28de/0x1302,0x28de/0x1303,0x28de/0x1304,0x28de/0x1305";
    }
    return out;
}
void nativeSteam(){
    if(!SDL_GetHintBoolean(SDL_HINT_JOYSTICK_HIDAPI,true))return;
    SDL_SetHintWithPriority(SDL_HINT_JOYSTICK_HIDAPI_STEAM,"1",SDL_HINT_OVERRIDE);
    for(auto key:{SDL_HINT_GAMECONTROLLER_IGNORE_DEVICES,SDL_HINT_GAMECONTROLLER_IGNORE_DEVICES_EXCEPT}){
        auto list=SDL_GetHint(key);
        if(!list||!*list||*list=='@')continue;
        bool allow=strcmp(key,SDL_HINT_GAMECONTROLLER_IGNORE_DEVICES_EXCEPT)==0;
        auto filtered=nativeSteamList(list,allow);
        if(filtered!=list && SDL_SetHintWithPriority(key,filtered.c_str(),SDL_HINT_OVERRIDE))
            log(allow?"Steam Controller added to SDL allow list":"Steam Controller removed from SDL ignore list");
    }
}
bool start(){
    if(setting(L"Version",0,0,100)!=1)return false;
    auto lib=std::wstring(systemDir)+L"\\SDL3.dll";
    if(!LoadLibraryExW(lib.c_str(),nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32)){
        log("SDL3 missing");return false;
    }
    SDL_SetMainReady();
    nativeSteam();
    if(!SDL_InitSubSystem(SDL_INIT_GAMEPAD)){log(SDL_GetError());return false;}
    SDL_SetGamepadEventsEnabled(false);
    SDL_SetJoystickEventsEnabled(false);
    menuDelay=setting(L"MenuDelayMs",600,200,2000);
    menuRepeat=setting(L"MenuRepeatMs",300,80,1500);
    tabDelay=setting(L"TabDelayMs",750,200,2000);
    tabRepeat=setting(L"TabRepeatMs",450,80,1500);
    deadzone=setting(L"Deadzone",20,5,85)*.01f;
    look=float(setting(L"LookSpeed",550,10,3000));
    pointer=float(setting(L"PointerSpeed",850,10,3000));
    touch=float(setting(L"TouchSpeed",1000,0,5000));
    gyroSpeed=float(setting(L"GyroSpeed",0,0,2000));
    invert=setting(L"InvertY",0,0,1)?-1.f:1.f;
    verbose=setting(L"Verbose",0,0,1)!=0;
    combatLog=setting(L"CombatLog",0,0,1)!=0;
    combatLook=setting(L"CombatLookSpeed",int(look),10,3000);
    combatInvert=setting(L"CombatInvertY",0,0,1)?-1.f:1.f;
    const wchar_t* sections[]={L"Play",L"Menu",L"Dialogue",L"Combat"};
    wchar_t section[1024];
    bool hasCombat=GetPrivateProfileSectionW(L"Combat",section,_countof(section),config)!=0;
    for(int c=0;c<Paused;c++)for(int i=0;i<=RT;i++){
        const char* name=i==LT?"lefttrigger":i==RT?"righttrigger":buttonName(i);
        if(!name)continue;
        wchar_t key[64],base[64],value[64];
        swprintf_s(key,L"%hs",name);
        wchar_t fallback[64]=L"none";
        if(c==Combat&&!hasCombat)swprintf_s(fallback,L"%hs",names[map[Play][i]]);
        GetPrivateProfileStringW(sections[c],key,fallback,base,64,config);
        GetPrivateProfileStringW(sections[c],key,base,value,64,personal);
        for(int j=0;j<Count;j++){
            wchar_t action[64];swprintf_s(action,L"%hs",names[j]);
            if(!_wcsicmp(value,action))map[c][i]=Action(j);
        }
    }
    map[Paused][SDL_GAMEPAD_BUTTON_EAST]=map[Paused][SDL_GAMEPAD_BUTTON_START]=Back;
    auto f=_wfopen((std::wstring(systemDir)+L"\\..\\Configs\\game.cfg").c_str(),L"rb");
    if(f){
        char data[16384];size_t n=fread(data,1,sizeof data,f);fclose(f);
        const char marker[]="[ConfigInputBindings]\x1d\0\0\0";
        auto p=std::search(data,data+n,marker,marker+sizeof(marker)-1);
        if(data+n-p>=25+sizeof bindings+20 && !memcmp(p+25+sizeof bindings+4,"[ConfigInputEnd]",16))
            memcpy(bindings,p+25,sizeof bindings);
    }
    log(modern?"ready + dialogue shortcuts":"ready, native pointer");
    return true;
}
void setupAim(){
    int count=SDL_GetNumGamepadTouchpads(pad);
    surface=count>1?1:count==1?0:-1;
    gyro=gyroSpeed>0 && SDL_GamepadHasSensor(pad,SDL_SENSOR_GYRO) &&
         SDL_SetGamepadSensorEnabled(pad,SDL_SENSOR_GYRO,true);
    char msg[240];
    snprintf(msg,sizeof msg,"%.120s touchpads=%d surface=%d gyro=%d speed=%.0f",
        SDL_GetGamepadName(pad)?SDL_GetGamepadName(pad):"controller",count,surface,gyro,gyroSpeed);
    log(msg);
}
bool poll(){
    static bool ready=start();
    if(!ready)return false;
    SDL_UpdateGamepads();
    if(pad && !SDL_GamepadConnected(pad)){
        SDL_CloseGamepad(pad);pad=nullptr;log("disconnected");return false;
    }
    if(!pad){
        static DWORD next=0;
        DWORD now=GetTickCount();
        if(next && LONG(now-next)<0)return false;
        next=now+750;
        int count=0;
        auto ids=SDL_GetGamepads(&count);
        for(int i=0;i<count&&!pad;i++)pad=SDL_OpenGamepad(ids[i]);
        SDL_free(ids);
        if(pad)setupAim();
        else{
            static DWORD scan;
            if(!scan||now-scan>=30000){
                scan=now;
                char msg[256];snprintf(msg,sizeof msg,"SDL scan pads=%d steam=%d hid=%d filter=%d error=%.130s",count,
                    SDL_GetHintBoolean(SDL_HINT_JOYSTICK_HIDAPI_STEAM,true),
                    SDL_GetHintBoolean(SDL_HINT_JOYSTICK_HIDAPI,true),
                    SDL_GetHint(SDL_HINT_GAMECONTROLLER_IGNORE_DEVICES)!=nullptr,SDL_GetError());
                log(msg);
            }
        }
    }
    HWND w=GetActiveWindow(),fg=GetForegroundWindow();
    return pad && w && !IsIconic(w) && (!fg || fg==w);
}
float axis(SDL_GamepadAxis a){
    float x=SDL_GetGamepadAxis(pad,a)/32768.f;
    return std::copysign(std::max(0.f,std::abs(x)-deadzone)/(1-deadzone),x);
}
#include "InputFocus.h"
void sample(Mouse& m,Context c,bool plain,DWORD now,float dt);
void step(Mouse& m){
    focus::beginFrame();
    frame={};
    bool plain=plainFrames!=0;
    bool paused=modern && *(BYTE*)0x61fbc4==2;
    Context c=guideFrames?Guide:paused?Paused:(plain||storyFrames)?Dialogue:uiFrames?Menu:combatFrames?Combat:Play;
    if(guideFrames)--guideFrames;
    if(combatFrames)--combatFrames;
    if(plainFrames)--plainFrames;
    if(storyFrames)--storyFrames;
    if(uiFrames)--uiFrames;
    static DWORD then=0;
    DWORD now=GetTickCount();
    float dt=std::min<DWORD>(now-then,50)*.001f;then=now;
    if(!poll()){
        connected=touching=false;cursorX=cursorY=0;return;
    }
    sample(m,c,plain,now,dt);
}
void sample(Mouse& m,Context c,bool plain,DWORD now,float dt){
    static bool wasPlain;
    bool change=!connected || last!=c || plain!=wasPlain;
    wasPlain=plain;
    if(change){
        focus::reset();
        log(c==Guide?"layout":c==Combat?"combat":c==Paused?"duel paused":c==Play?"play":c==Menu?"menu":plain?"waitForUser":"dialogue");
        touching=false;remX=remY=0;cursorX=cursorY=0;
    }
    connected=true;last=c;
    bool actions[Count]{},held[RT+1]{};
    for(int i=0;i<=RT;i++){
        bool down=i>=LT?SDL_GetGamepadAxis(pad,i==LT?SDL_GAMEPAD_AXIS_LEFT_TRIGGER:SDL_GAMEPAD_AXIS_RIGHT_TRIGGER)>14500:
            SDL_GetGamepadButton(pad,SDL_GamepadButton(i))!=0;
        blocked[i]=down && (change||blocked[i]);
        if((held[i]=down&&!blocked[i]))actions[map[c][i]]=true;
    }
    float lx=axis(SDL_GAMEPAD_AXIS_LEFTX),ly=axis(SDL_GAMEPAD_AXIS_LEFTY);
    float rx=axis(SDL_GAMEPAD_AXIS_RIGHTX),ry=axis(SDL_GAMEPAD_AXIS_RIGHTY);
    bool game=c==Play||c==Combat;
    static focus::Press accept,back,previousTab,nextTab;
    bool previous=previousTab.take(c==Guide?held[SDL_GAMEPAD_BUTTON_LEFT_STICK]:c==Menu&&actions[PreviousTab],now);
    bool next=nextTab.take(c==Guide?held[SDL_GAMEPAD_BUTTON_RIGHT_STICK]:c==Menu&&actions[NextTab],now);
    int tabStep=int(next)-int(previous);
    bool closeGuide=c==Guide&&(held[SDL_GAMEPAD_BUTTON_EAST]||held[SDL_GAMEPAD_BUTTON_BACK]||held[SDL_GAMEPAD_BUTTON_START]);
    bool click=accept.take(actions[Click]||actions[Confirm],now);
    bool cancel=back.take(actions[Back]||closeGuide,now);
    actions[Back]=cancel&&!closeGuide;
    if(actions[Confirm])actions[Confirm]=click;
    if(c==Guide){
        rx=ry=0;
        static focus::Repeat pages;
        static int stick;
        if(change)stick=0;
        stick=fabsf(lx)>(stick?.3f:.55f)?(lx<0?-1:1):0;
        bool left=held[SDL_GAMEPAD_BUTTON_LEFT_SHOULDER]||held[SDL_GAMEPAD_BUTTON_DPAD_LEFT]||stick<0;
        bool right=held[SDL_GAMEPAD_BUTTON_RIGHT_SHOULDER]||held[SDL_GAMEPAD_BUTTON_DPAD_RIGHT]||stick>0;
        int page=pages.pulse(int(right)-int(left),now,change,tabDelay,tabRepeat);
        if(tabStep)page=tabStep;
        if(page)frame.bind(page<0?3:2);
        if(cancel)frame.bind(10);
    }else if(game){
        if(actions[Layout])frame.bind(22);
        if(ly<-.22f)frame.bind(0);
        if(ly>.22f)frame.bind(1);
        if(lx>.22f)frame.bind(2);
        if(lx<-.22f)frame.bind(3);
        if(actions[Jump]||actions[Fly])frame.bind(8);
        if(actions[Use]||actions[Cast])frame.bind(6);
        if(actions[Spell])frame.bind(7);
        if(actions[Prev])frame.bind(19);
        if(actions[Next])frame.bind(18);
        for(int i=0;i<5;i++)if(actions[Slot1+i])frame.bind(13+i);
        if(actions[Sprint])frame.keys[42]=128;
        ry*=c==Combat?combatInvert:invert;
    }else if(c==Menu){
        focus::direction=focus::navigation(held,now,change,lx,ly);
        focus::press=click&&actions[Click];
        focus::cancel=cancel;
        focus::pending.sample(focus::current,now,focus::press,cancel,
            actions[Click]||actions[RightClick]||cancel?0:tabStep);
        // Only a drag that began on a draggable control needs a held mouse
        // state. Never transfer that hold to the next window or a new tab.
        static DWORD dragScreen;
        if(!actions[Click]||change||focus::panelOpen||focus::current!=dragScreen)dragScreen=0;
        if(focus::press&&!focus::panelOpen){
            bool slider=focus::current==focus::settings&&focus::sliderOffset(focus::selected);
            bool inventory=focus::current==0x5a6efc&&focus::selected<0x6000;
            if(slider||inventory)dragScreen=focus::current;
        }
        actions[Click]=actions[Click]&&(click||dragScreen)&&!focus::panelOpen&&focus::selected!=focus::modsId;
        if(focus::panelOpen)actions[Back]=false;
        if((verbose||combatLog)&&(focus::press||cancel)){
            char msg[112];sprintf_s(msg,"ui input=%s screen=%lx id=%x panel=%d drag=%d",
                cancel?"back":"accept",focus::current,focus::selected,focus::panelOpen,dragScreen!=0);
            log(msg);
        }
    }else if(c==Dialogue){
        rx=ry=0;
        static focus::Repeat replies;
        int step=replies.pulse(ly<-.55f?-1:ly>.55f?1:0,now,change,menuDelay,menuRepeat);
        actions[Up]|=step<0;actions[Down]|=step>0;
    }else{
        rx=ry=0;
    }
    if(actions[Inventory])frame.bind(modern?27:21);
    if(actions[Deck])frame.bind(28);
    if(actions[Back])frame.keys[1]=128;
    if(actions[Click])frame.buttons[0]=128;
    if(actions[RightClick])frame.buttons[1]=128;
    if(actions[Confirm]){
        if(plain)frame.buttons[0]=128;
        else frame.keys[28]=128;
    }
    if(actions[Up])frame.keys[200]=128;
    if(actions[Down])frame.keys[208]=128;
    for(int i=0;i<9;i++)if(actions[Reply1+i])frame.keys[2+i]=128;
    frame.skip=actions[Skip];
    if(frame.skip)frame.keys[57]=128;
    static focus::Repeat wheel;
    m.wheel+=120*wheel.pulse(int(actions[WheelUp])-int(actions[WheelDown]),now,change,menuDelay,menuRepeat);
    float speed=(c==Combat?combatLook:c==Play?look:pointer)*dt;
    remX+=rx*speed;remY+=ry*speed;
    bool finger=false;
    float x=0,y=0,swipeX=0,swipeY=0,gx=0,gy=0;
    if((game||c==Menu) && touch && surface>=0 &&
       SDL_GetGamepadTouchpadFinger(pad,surface,0,&finger,&x,&y,nullptr) && finger){
        if(touching){
            swipeX=(x-tx)*touch;
            swipeY=(y-ty)*touch*(c==Combat?combatInvert:c==Play?invert:1.f);
        }
        tx=x;ty=y;touching=true;
    }else touching=false;
    if(c==Combat && gyro && !change){
        float rate[3]{};
        if(SDL_GetGamepadSensorData(pad,SDL_SENSOR_GYRO,rate,3)){
            auto clean=[](float v){return std::isfinite(v)&&fabsf(v)>.012f?v:0.f;};
            gx=-clean(rate[1])*dt*gyroSpeed;
            gy=-clean(rate[0])*dt*gyroSpeed*combatInvert;
        }
    }
    remX+=swipeX+gx;remY+=swipeY+gy;
    if(c==Combat && (verbose||combatLog) && (swipeX||swipeY||gx||gy)){
        static DWORD lastAim;
        if(now-lastAim>=100){
            char msg[128];sprintf_s(msg,"aim touch=%.2f,%.2f gyro=%.2f,%.2f",swipeX,swipeY,gx,gy);
            log(msg);lastAim=now;
        }
    }
    LONG dx=LONG(remX),dy=LONG(remY);remX-=dx;remY-=dy;
    if(game){m.x+=dx;m.y+=dy;}
    else {cursorX+=dx;cursorY+=dy;}
    if(combatLog && c==Play){
        static unsigned prior;
        unsigned move=0;
        for(int i=0;i<4;i++)if(bindings[i].offset<256 && frame.keys[bindings[i].offset])move|=1u<<i;
        if(prior!=move){
            char msg[100];sprintf_s(msg,"explore left=%.2f,%.2f move=%d%d%d%d",lx,ly,!!(move&1),!!(move&2),!!(move&4),!!(move&8));
            log(msg);prior=move;
        }
    }
    if(verbose || combatLog){
        static bool prior[Count]{};
        static DWORD reply,stamp;
        DWORD selected=modern&&c==Dialogue?*(DWORD*)0x61fb78:0;
        char line[160];
        for(int i=1;i<Count;i++){
            bool traced=actions[i]&&(verbose||c==Combat||c==Paused);
            if(traced==prior[i])continue;
            sprintf_s(line,"%s %s",names[i],traced?"down":"up");
            log(line);prior[i]=traced;
        }
        if((verbose||combatLog) && selected!=reply){
            sprintf_s(line,"reply=%lu",selected);log(line);reply=selected;
        }
        if((verbose||c==Combat) && (lx||ly||rx||ry) && now-stamp>=150){
            sprintf_s(line,"left=%.2f,%.2f right=%.2f,%.2f move=%d%d%d%d look=%ld,%ld",
                lx,ly,rx,ry,ly<-.22f,ly>.22f,lx>.22f,lx<-.22f,m.x,m.y);
            log(line);stamp=now;
        }
    }
}

// Steam calls GetDeviceState after accumulating buffered press/release counts.
// Merge both representations so a held action has exactly one press edge.
template<int N> void merge(BYTE* state,BYTE* edges,const BYTE* overlay){
    static BYTE previous[N]{};
    for(int i=0;i<N;i++){
        if(previous[i]!=overlay[i] && !(state[i]&128))edges[2*i+!overlay[i]]=1;
        state[i]|=overlay[i];previous[i]=overlay[i];
    }
}
using State=HRESULT(WINAPI*)(void*,DWORD,void*);
HRESULT original(void* device,DWORD size,void* data){
    return reinterpret_cast<State>((*reinterpret_cast<void***>(device))[9])(device,size,data);
}
HRESULT WINAPI keyboard(void* device,BYTE* data){
    HRESULT result=original(device,256,data);
    if(SUCCEEDED(result)){
        focus::hotkey(data);
        bool queued=connected&&last==Menu&&focus::pending.back&&!focus::panelOpen;
        if(queued)frame.keys[1]=128;
        merge<256>(data,data+256,frame.keys);
        if(queued)data[258]=1;
    }
    return result;
}
HRESULT WINAPI mouse(void* device,BYTE* data){
    HRESULT result=original(device,16,data);
    if(SUCCEEDED(result)){
        auto& m=*reinterpret_cast<Mouse*>(data);
        step(m);
        // GetDeviceData clears the buffered counts on each poll. Refill
        // only until hit() consumes this press, not for the button hold.
        bool queued=connected&&last==Menu&&focus::pending.click&&!focus::panelOpen&&focus::selected!=focus::modsId;
        if(queued)frame.buttons[0]=128;
        merge<4>(m.buttons,data+16,frame.buttons);
        if(queued)data[16]=1;
    }else frame={};
    return result;
}
BOOL WINAPI position(POINT* point){
    auto get=*reinterpret_cast<decltype(&GetCursorPos)*>(0x5a5278);
    if(!get(point))return FALSE;
    static POINT raw{};
    auto& virt=focus::virt;
    static bool active;
    if(!connected || last==Play || last==Combat || last==Paused){active=false;return TRUE;}
    bool motion=active&&(raw.x!=point->x||raw.y!=point->y);
    if(!active||motion)virt=*point;
    focus::moved=cursorX||cursorY;
    if(motion)focus::physical=true;
    if(focus::moved||focus::direction||focus::press)focus::physical=false;
    raw=*point;active=true;
    RECT rect{};
    if(GetClientRect(GetActiveWindow(),&rect)&&rect.right&&rect.bottom){
        virt.x=std::clamp(virt.x+cursorX,0L,rect.right-1);
        virt.y=std::clamp(virt.y+cursorY,0L,rect.bottom-1);
        *point=virt;
        static DWORD stamp;
        if(verbose && (cursorX||cursorY) && GetTickCount()-stamp>=150){
            char msg[80];sprintf_s(msg,"pointer=%ld,%ld",virt.x,virt.y);
            log(msg);stamp=GetTickCount();
        }
    }
    cursorX=cursorY=0;
    return TRUE;
}
SHORT WINAPI shortcut(int vk){
    auto get=*reinterpret_cast<decltype(&GetAsyncKeyState)*>(0x5a5310);
    // Only the primary Duel paused page. Its Resume result is zero.
    // Consume this edge in the existing UX dispatch, never select Exit.
    if(vk==VK_ESCAPE && last==Paused && frame.keys[1] && *(BYTE*)0x61fbc4==2){
        *(BYTE*)0x61fbc4=0;
        *(BYTE*)0x61fbc5=1;
        combatFrames=3;
        log("duel resume");
    }
    if(vk==VK_LBUTTON && last==Menu && focus::current==0x5a6cb8 && frame.buttons[0])return SHORT(0x8000);
    return get(vk)|((vk==VK_SPACE?frame.skip:vk==VK_ESCAPE&&frame.keys[1])?0x8000:0);
}
void __stdcall onCursor(DWORD cursor){focus::draw(cursor);}
__declspec(naked) void drawCursor(){
    __asm {
        cmp byte ptr [ecx],0
        je hidden
        mov uiFrames,3
        pushad
        push ecx
        call onCursor
        popad
    hidden:
        push esi
        mov esi,ecx
        cmp byte ptr [esi],0
        push 042234bh
        ret
    }
}
__declspec(naked) void story(){
    __asm {
        // setTalkLabels mode 1 uses native side-by-side buttons 2 and 3.
        // Leave the reply list and ordinary waitForUser in Dialogue.
        mov plainFrames,0
        cmp dword ptr [ebx+05c8h],1
        jne narration
        mov storyFrames,0
        mov uiFrames,3
        jmp done
    narration:
        mov storyFrames,3
    done:
        lea esi,[ebx+04cch]
        ret
    }
}
__declspec(naked) void answers(){
    __asm {
        cmp dword ptr [ebx+0fch],eax
        jle empty
        mov storyFrames,3
        mov plainFrames,0
        ret
    empty:
        mov plainFrames,3
        ret
    }
}
// 41FB3E owns local duel selection. Observe the result after it processes
// previous/next and slots, before it advances the active fairy. Never keep
// pointers to the duel or its input object beyond the current invocation.
void __stdcall duel(const BYTE* owner){
    static int active=-1,selected=-1;
    int a=*(const int*)(owner+0xf4),s=*(const int*)(owner+0x350);
    if(connected && (combatLog||verbose) && (!combatFrames||a!=active||s!=selected)){
        char line[96];sprintf_s(line,"duel active=%d selected=%d",a+1,s+1);log(line);
    }
    active=a;selected=s;combatFrames=3;
}
void __stdcall controls(const BYTE* player){
    if(!combatFrames || !connected || !(combatLog||verbose))return;
    static unsigned prior;
    unsigned flags=0;
    for(unsigned i:{4u,5u,6u,7u,8u,11u,12u})if(player[i])flags|=1u<<i;
    if(flags==prior)return;
    prior=flags;
    char line[128];
    sprintf_s(line,"duel input move=%d%d%d%d fly=%d cast=%d spell=%d",
        player[4],player[5],player[6],player[7],player[8],player[11],player[12]);
    log(line);
}
__declspec(naked) void observeDuel(){
    __asm {
        pushfd
        pushad
        push esi
        call duel
        popad
        popfd
        mov ecx,[esi+0e0h]
        ret
    }
}
__declspec(naked) void observeControls(){
    __asm {
        pushfd
        pushad
        push esi
        call controls
        popad
        popfd
        mov eax,[esi+18h]
        mov ecx,[esi+1ch]
        ret
    }
}
#include "InputLayout.h"
struct Site {
    DWORD address;
    const char* expected;
    unsigned length;
    DWORD callback;
    bool jump=false;
};
Site sites[]={
    {0x41ac1b,"\x68\0\x01\0\0\x50\xff\x51\x24",9,DWORD(keyboard)},
    {0x41a8b2,"\x6a\x10\x50\xff\x51\x24",6,DWORD(mouse)},
    {0x4223b6,"\xff\x15\x78\x52\x5a\0",6,DWORD(position)},
    {0x422345,"\x56\x8b\xf1\x80\x3e\0",6,DWORD(drawCursor),true},
    {0x41fcb6,"\x8b\x8e\xe0\0\0\0",6,DWORD(observeDuel)},
    {0x42b0ab,"\x8b\x46\x18\x8b\x4e\x1c",6,DWORD(observeControls)},
    {0x4a3fd9,"\xe8\xc7\x3d\xfa\xff",5,DWORD(guide::update)},
    {0x447909,"\xe8\x87\x05\0\0",5,DWORD(guide::draw)},
    {0x44319d,"\xe8\xf9\x54\x03\0",5,DWORD(focus::hit)},
    {0x46517a,"\x8d\xb3\xcc\x04\0\0",6,DWORD(story)},
    {0x4652fb,"\x39\x83\xfc\0\0\0",6,DWORD(answers)},
    {0x5a4ebb,"\xff\x15\x10\x53\x5a\0",6,DWORD(shortcut)},
    {0x64178c,"\xff\x15\x10\x53\x5a\0",6,DWORD(shortcut)},
    {0x5a4785,"\xff\x15\x10\x53\x5a\0",6,DWORD(shortcut)},
    {0x44273e,"\xe8\xde\x49\xfc\xff",5,DWORD(focus::sliderHeld)},
    {0x641dda,"\xff\x15\x10\x53\x5a\0",6,DWORD(shortcut)}
};
void install(){
    auto exe=(BYTE*)GetModuleHandleW(nullptr);
    if(DWORD(exe)!=0x400000)return;
    auto nt=(IMAGE_NT_HEADERS*)(exe+((IMAGE_DOS_HEADER*)exe)->e_lfanew);
    if(nt->FileHeader.TimeDateStamp!=0x3f35fb8a || nt->OptionalHeader.SizeOfImage<0x242000)return;
    if(!GetModuleFileNameW(nullptr,systemDir,MAX_PATH)||!wcsrchr(systemDir,L'\\'))return;
    *wcsrchr(systemDir,L'\\')=0;
    if(swprintf_s(config,L"%s\\..\\Configs\\Gamepad.ini",systemDir)<0 ||
       swprintf_s(personal,L"%s\\..\\Configs\\Gamepad.user.ini",systemDir)<0 ||
       GetFileAttributesW(config)==INVALID_FILE_ATTRIBUTES)return;
    modern=!memcmp((void*)0x465303,"\xe9\xf8\xb5\x1d\0",5);
    unsigned count=modern?_countof(sites):9;
    DWORD saved[_countof(sites)]{},unused;
    for(unsigned i=0;i<count;i++){
        auto& s=sites[i];
        if(memcmp((void*)s.address,s.expected,s.length))return;
    }
    unsigned held=0;
    for(;held<count;held++){
        auto& s=sites[held];
        if(!VirtualProtect((void*)s.address,s.length,PAGE_EXECUTE_READWRITE,&saved[held]))break;
    }
    if(held==count)for(unsigned i=0;i<count;i++){
        auto& s=sites[i];
        BYTE* code=(BYTE*)s.address;
        // The two device calls already have the output pointer on the stack.
        if(i<2)*code++=0x50;
        *code++=s.jump?0xe9:0xe8;
        DWORD delta=s.callback-DWORD(code+4);
        memcpy(code,&delta,4);code+=4;
        memset(code,0x90,s.address+s.length-DWORD(code));
        FlushInstructionCache(GetCurrentProcess(),(void*)s.address,s.length);
    }
    while(held){
        auto& s=sites[--held];
        VirtualProtect((void*)s.address,s.length,saved[held],&unused);
    }
}
}
#include "ChineseText.h"
BOOL WINAPI DllMain(HINSTANCE,DWORD reason,LPVOID){
    if(reason==DLL_PROCESS_ATTACH){ input::install(); han::install(); }
    return TRUE;
}
