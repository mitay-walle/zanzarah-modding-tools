// Steam 743506: the visible cursor and the button list belong to the same
// screen. Resolve a fresh button on each hit test. Never keep a widget pointer.
extern "C" __declspec(dllimport) int __cdecl ZanInputFocus(int,int,int,int,int,int,int,NavPanel*);
namespace focus {
struct Widget {
    DWORD type;
    BYTE hot,flags[3];
    int id;
    BYTE enabled,hover,reserved[2];
    void* list;
    int x,y,w,h;
    int cx()const{return x+w/2;}
    int cy()const{return y+h/2;}
};
struct List {
    void* viewport;
    int capacity,unused,count,freeCount;
    Widget** items;
    int* order;
};
static_assert(offsetof(Widget,x)==0x14 && offsetof(List,items)==0x14);
struct Memory { DWORD screen; int id; };
Memory history[16]{};
unsigned nextSlot;
int direction;
bool moved,physical,press,cancel;
// DirectInput can poll more than once before the screen handles a frame.
// Keep the command until its owner runs, never across a change of window.
struct Pending {
    DWORD screen=0,stamp=0;
    bool click=false,back=false;
    int tab=0,target=0;
    void sample(DWORD owner,DWORD now,bool accept,bool dismiss,int step=0){
        if(!owner||owner!=screen||now-stamp >=100){click=back=false;tab=target=0;}
        if(!owner||(!accept&&!dismiss&&!step))return;
        tab=step;target=0;
        screen=owner;stamp=now;click=accept;back=dismiss;
    }
} pending;
POINT virt;
DWORD current;
int selected;
// Native settings updates a dragged slider at 442775. Request exactly
// one update through that path, without sending a click to any other UI.
bool adjust;
bool __fastcall sliderHeld(void* device,void*){
    if(adjust){adjust=false;return true;}
    return reinterpret_cast<bool(__thiscall*)(void*)>(0x407121)(device);
}
int sliderOffset(int id){
    switch(id){
    case 0x6022:return 0x128;
    case 0x6023:return 0x11c;
    case 0x6030:return 0x134;
    case 0x6031:return 0x140;
    case 0x6050:return 0x14c;
    default:return 0;
    }
}
void reset(){
    adjust=false;pending={};
    direction=0;current=0;selected=0;physical=press=cancel=false;
}
// A button can remain physically down across multiple native windows.
// A short drop in the report is not a second press.
struct Press {
    bool down=false;
    DWORD lastDown=0;
    bool take(bool held,DWORD now){
        bool fire=held&&!down;
        if(held){lastDown=now;down=true;}
        else if(now-lastDown>=45)down=false;
        return fire;
    }
};
struct Repeat {
    int held=0;
    DWORD next=0;
    int pulse(int key,DWORD now,bool change,DWORD delay,DWORD period){
        if(change||held!=key){held=key;next=now+delay;return key;}
        if(!key||LONG(now-next)<0)return 0;
        next=now+period;
        return key;
    }
};
int navigation(const bool* held,DWORD now,bool change,float lx,float ly){
    static Repeat repeat;
    int key=0;
    for(int i=0;i<4;i++){
        int id=SDL_GAMEPAD_BUTTON_DPAD_UP+i;
        if(held[id] && map[Menu][id]==None)key=i==0?VK_UP:i==1?VK_DOWN:i==2?VK_LEFT:VK_RIGHT;
    }
    static bool latched;
    if(change)latched=false;
    float ax=fabsf(lx),ay=fabsf(ly);
    latched=std::max(ax,ay)>(latched?.28f:.48f);
    bool stick=!key&&latched;
    if(stick){
        bool horizontal=ax>ay;
        // Don't restart the delay when a held stick wobbles near a diagonal.
        if(!change&&repeat.held&&fabsf(ax-ay)<.14f)
            horizontal=repeat.held==VK_LEFT||repeat.held==VK_RIGHT;
        key=horizontal?(lx<0?VK_LEFT:VK_RIGHT):(ly<0?VK_UP:VK_DOWN);
    }
    return repeat.pulse(key,now,change,stick?menuDelay:380,stick?menuRepeat:135);
}
bool valid(Widget* b,int width,int height,int logical){
    return b && b->enabled && b->id>0 && b->w>1 && b->h>1 &&
        b->w<=width && b->h<=height && b->x>=-width && b->x<width*2 &&
        b->y>=-height && b->y<height*2 &&
        abs(b->cy()-height/2)*2<logical && abs(b->cx()-width/2)*2*height<logical*width;
}
constexpr int modsId=0x6fff;
constexpr DWORD settings=0x5a64ac,pauseMenu=0x5a6e88;
struct Target {Widget* widget;NavBox box;};
using Targets=std::vector<Target>;
Targets targets(List* list,int width,int height,int logical,DWORD screen,Widget* tab){
    Targets out;
    if(list->count<=0||list->count>list->capacity||list->count>4096||!list->order||!list->items)return out;
    out.reserve(list->count+1);
    auto add=[&](Widget* b){
        if(!valid(b,width,height,logical))return;
        // The native hit test stops at the first enabled rectangle. Never
        // probe it for hypothetical moves: it also changes hover and sound.
        for(auto& t:out){
            auto& r=t.box;
            if(b->cx()>r.x&&b->cx()<r.x+r.w&&b->cy()>r.y&&b->cy()<r.y+r.h)return;
        }
        if(screen==settings && b->id==0x6000)return; // inert captions, all share this id
        out.push_back({b,{b->x,b->y,b->w,b->h,screen==settings&&sliderOffset(b->id)?1:0}});
    };
    if(tab)add(tab);
    for(int i=0;i<list->count;i++){
        int index=list->order[i];
        if(index>=0&&index<list->capacity)add(list->items[index]);
    }
    return out;
}
int neighbor(const Targets& nodes,int from,int key,bool managed=false){
    bool horizontal=key==VK_LEFT||key==VK_RIGHT;
    int sign=key==VK_LEFT||key==VK_UP?-1:1;
    auto& a=nodes[from].box;
    if(a.axis==(horizontal?1:2))return from;
    int best=from,score=INT_MAX;
    for(int i=0;i<int(nodes.size());i++){
        auto& b=nodes[i].box;
        if(managed&&!horizontal&&a.group&&a.row>=0&&a.group==b.group&&b.row==a.row+sign)return i;
        int dx=b.cx()-a.cx(),dy=b.cy()-a.cy();
        int forward=sign*(horizontal?dx:dy);
        if(forward<=0)continue;
        bool inX=a.cx()>=b.x&&a.cx()<b.x+b.w,inY=a.cy()>=b.y&&a.cy()<b.y+b.h;
        if(!managed&&!horizontal&&inY&&
           (nodes[from].widget->id==modsId||nodes[i].widget->id==modsId))continue;
        int side=horizontal?std::max(0,abs(dy)-b.h/2):std::max(0,abs(dx)-b.w/2);
        if(managed){
            if(horizontal?inX:inY)continue;
            side=horizontal?(inY?0:abs(dy)):(inX?0:abs(dx));
        }
        int cost=forward+side*(managed?3:4);
        if(cost<score){score=cost;best=i;}
    }
    return best;
}
int choose(const Targets& nodes,int remembered,int key){
    int best=-1;
    for(int i=0;i<int(nodes.size());i++){
        auto b=nodes[i].widget;
        if(b->id==remembered){best=i;break;}
        if(best<0||b->cy()<nodes[best].box.cy()||
           (b->cy()==nodes[best].box.cy()&&b->cx()<nodes[best].box.cx()))best=i;
    }
    return best<0||!key?best:neighbor(nodes,best,key);
}

struct Mark {NavBox box;int edges[4];bool reached;};
std::vector<Mark> marks;
bool debug;
DWORD topCursor,painted,owner;
int active,units;
bool panelOpen;
void beginFrame(){
    // The last visible cursor drawn belongs to the foreground window.
    topCursor=painted;painted=owner=0;
    marks.clear();
}
void hotkey(BYTE* keys){
    static bool held;
    bool down=(keys[0x44]&128)!=0;
    if(down&&!held){
        debug=!debug;
        log(debug?"navigation F10 on":"navigation F10 off");
    }
    held=down;
    keys[0x44]=keys[256+2*0x44]=keys[257+2*0x44]=0;
}
void snapshot(const Targets& nodes,int start,int w,int h,int logical,bool managed){
    marks.clear();
    if(start<0||start>=int(nodes.size()))return;
    active=start;units=logical;
    for(int i=0;i<int(nodes.size());i++){
        Mark mark{nodes[i].box};
        mark.box.x-=w/2;mark.box.y-=h/2;
        for(int d=0;d<4;d++)mark.edges[d]=neighbor(nodes,i,VK_LEFT+d,managed);
        marks.push_back(mark);
    }
    std::vector<int> queue{start};
    marks[start].reached=true;
    for(size_t i=0;i<queue.size();i++)for(int j:marks[queue[i]].edges){
        if(!marks[j].reached){queue.push_back(j);marks[j].reached=true;}
    }
}
void draw(DWORD cursor){
    painted=cursor;
    if(!debug||owner!=cursor||marks.empty()||guideFrames)return;
    char* context=*(char**)0x61af20;
    int* raster=*(int**)0x607580;
    if(!context||!raster)return;
    auto surface=*(IDirectDrawSurface7**)(context+(int)raster+4);
    int w=raster[3],h=raster[4];
    HDC dc=nullptr;
    if(!surface||w<640||h<480||FAILED(surface->GetDC(&dc)))return;
    int saved=SaveDC(dc);
    if(!saved){surface->ReleaseDC(dc);return;}
    auto X=[&](int x){return w/2+MulDiv(x,h,units);};
    auto Y=[&](int y){return h/2+MulDiv(y,h,units);};
    SelectObject(dc,GetStockObject(NULL_BRUSH));
    int thick=std::max(1,h/600);
    HPEN pens[]={CreatePen(PS_SOLID,thick,RGB(34,199,211)),CreatePen(PS_SOLID,thick+2,RGB(255,215,48)),
        CreatePen(PS_SOLID,thick+2,RGB(255,40,44))};
    int missing=0,edges=0;
    for(int pass=0;pass<2;pass++){
        SelectObject(dc,pens[pass]);
        for(int i=0;i<int(marks.size());i++){
            if((i==active)!=bool(pass))continue;
            auto& a=marks[i].box;
            int x=X(a.cx()),y=Y(a.cy());
            for(int j:marks[i].edges){
                if(i==j)continue;
                edges++;
                auto& b=marks[j].box;
                int u=X(b.cx()),v=Y(b.cy());
                MoveToEx(dc,x,y,nullptr);LineTo(dc,u,v);
                double len=std::hypot(u-x,v-y);
                if(len<5)continue;
                double dx=(u-x)*std::min(len*.18,h*.009)/len,dy=(v-y)*std::min(len*.18,h*.009)/len;
                int tx=(x+2*u)/3,ty=(y+2*v)/3;
                MoveToEx(dc,int(tx-dx-dy*.55),int(ty-dy+dx*.55),nullptr);
                LineTo(dc,tx,ty);LineTo(dc,int(tx-dx+dy*.55),int(ty-dy-dx*.55));
            }
        }
    }
    for(int i=0;i<int(marks.size());i++){
        auto& a=marks[i].box;
        if(!marks[i].reached)missing++;
        SelectObject(dc,pens[i==active?1:marks[i].reached?0:2]);
        Rectangle(dc,X(a.x),Y(a.y),X(a.x+a.w),Y(a.y+a.h));
    }
    RestoreDC(dc,saved);
    for(auto pen:pens)DeleteObject(pen);
    HRESULT result=surface->ReleaseDC(dc);
    static std::string prior;
    char msg[160];sprintf_s(msg,"navigation draw layer=%s nodes=%u links=%d focus=%d unreachable=%d hr=%lx",
        panelOpen?"Mods":"game",unsigned(marks.size()),edges,active,missing,result);
    if(prior!=msg){log(msg);prior=msg;}
}
// Native dialogue dispatch at 464FA5 and 46523D checks the spell draw
// and trade list before the reply strip. They share the dialogue vtable.
DWORD focusScreen(DWORD screen,const BYTE* view){
    if(screen==0x5a5f78)return 0;
    if(screen!=0x5a6e3c||!modern)return screen;
    if(view[0x314])return screen+1;
    if(view[0x5cc]&&*reinterpret_cast<const int*>(view+0x5c8)==1)return screen+3;
    if(*reinterpret_cast<const int*>(view+0x160)>0)return screen+2;
    return 0;
}
// Native pages have different window classes and different command IDs.
// Zero marks the current (inert) page. Never cycle through exit or action buttons.
int tabTarget(const Targets& nodes,DWORD screen,const BYTE* view,int origin,int step){
    auto find=[&](int id)->Widget*{
        for(auto& n:nodes)if(n.widget->id==id)return n.widget;
        return nullptr;
    };
    auto cycle=[&](const int* ids,int count,int active){
        for(int i=1;i<count;i++){
            int id=ids[(active+count+i*step)%count];
            if(id&&find(id))return id;
        }
        return 0;
    };
    if(screen==settings){
        constexpr int ids[]={modsId,0x6001,0x6002};
        DWORD page=*reinterpret_cast<const DWORD*>(view+0x100);
        return page<=1?cycle(ids,3,page+1):0;
    }
    static constexpr struct Row {DWORD screen;int ids[4];} rows[]={
        {0x5a6ea4,{0,0x6209,0x620a,0x6201}},
        {0x5a6ed0,{0x6102,0,0x6103,0x6101}},
        {0x5a6050,{5,3,0,4}},
        {0x5a6efc,{0x303,0x302,0x304,0}}
    };
    for(auto& row:rows)if(screen==row.screen){
        int active=int(std::find(row.ids,row.ids+4,0)-row.ids);
        int upper=cycle(row.ids,4,active);
        if(screen!=0x5a6efc)return upper;
        if(*reinterpret_cast<const int*>(view+0x428))return 0;
        constexpr int side[]={0x102,0x105,0x104,0x103};
        if(upper&&std::find(side,side+4,origin)==side+4)return upper;
        for(int i=0;i<4;i++){
            auto b=find(side[i]);
            if(b&&b->flags[0])return cycle(side,4,i);
        }
    }
    return 0;
}
Widget* __fastcall hit(List* list,void*,int x,int y){
    auto native=reinterpret_cast<Widget*(__thiscall*)(List*,int,int)>(0x47869b);
    auto view=reinterpret_cast<BYTE*>(list)-0x1c;
    adjust=false;
    bool control=connected&&last==Menu;
    DWORD cursor=DWORD(view+0x44);
    if((!control&&!debug)||guideFrames)return native(list,x,y);
    if(topCursor&&topCursor!=cursor)return nullptr;
    DWORD screen=focusScreen(*reinterpret_cast<DWORD*>(view),view);
    if(!screen)return native(list,x,y);
    auto viewport=static_cast<int*>(list->viewport);
    if(!viewport)return native(list,x,y);
    int w=viewport[0x910/4],h=viewport[0x914/4];
    if(w<640||h<480||w>16384||h>16384)return native(list,x,y);
    bool scaled=*(BYTE*)0x44318f==0xe8 && *(DWORD*)0x443190==0x640140-0x443194;
    int logical=scaled?480:h;
    bool confirm=modern&&screen==pauseMenu&&*reinterpret_cast<int*>(view+0x168)!=0;
    if(confirm)screen++;
    bool accept=control&&pending.screen==screen&&pending.click;
    bool dismiss=control&&pending.screen==screen&&pending.back;
    int step=control&&pending.screen==screen?pending.tab:0;
    int target=accept?pending.target:0;
    pending={};
    Memory* saved=nullptr;
    for(auto& m:history)if(m.screen==screen)saved=&m;
    if(!saved){saved=&history[nextSlot++%_countof(history)];*saved={screen,0};}
    int key=control&&!step&&!target?direction:0;direction=0;
    if(screen==0x5a6e3f){
        if(key==VK_UP)key=VK_LEFT;
        if(key==VK_DOWN)key=VK_RIGHT;
    }
    owner=cursor;
    bool returning=panelOpen;
    panelOpen=false;
    Widget tab{};
    if(screen==settings && *(DWORD*)0x61fa70>1 && *reinterpret_cast<DWORD*>(view+0x100)<=1){
        static bool ready=SUCCEEDED(__HrLoadAllImportsForDll("ZanInputUI.dll"));
        static NavPanel panel;
        panel.count=0;panel.focus=-1;
        bool click=accept&&(!target||target==modsId),back=dismiss;
        press=cancel=false; // multiple hit tests in one input frame
        int layer=ready?ZanInputFocus(target==modsId?174:x-w/2,target==modsId?-223:y-h/2,key,click,back,control,step,debug?&panel:nullptr):0;
        if(layer==1){
            panelOpen=true;
            if(debug){
                Targets managed;
                for(int i=0;i<panel.count;i++)managed.push_back({nullptr,panel.boxes[i]});
                snapshot(managed,panel.focus,0,0,logical,true);
            }
            if(verbose&&(key||click||back))log("focus ZanUI");
            return nullptr;
        }
        if(layer==2){
            tab.id=modsId;tab.enabled=1;
            tab.x=w/2+156;tab.y=h/2-237;tab.w=36;tab.h=29;
        }
    }
    auto nodes=targets(list,w,h,logical,screen,tab.enabled?&tab:nullptr);
    if(confirm)nodes.erase(std::remove_if(nodes.begin(),nodes.end(),[](const Target& t){
        return t.widget->id!=0x6304&&t.widget->id!=0x6305;
    }),nodes.end());
    bool onTab=tab.enabled&&x>=tab.x&&x<tab.x+tab.w&&y>=tab.y&&y<tab.y+tab.h;
    auto hover=onTab?&tab:native(list,x,y);
    bool changed=current!=screen||returning;
    bool under=std::any_of(nodes.begin(),nodes.end(),[&](const Target& t){return t.widget==hover;});
    int origin=changed?saved->id:under?hover->id:saved->id;
    if(!origin&&confirm)origin=0x6305;
    if(!origin&&tab.enabled)origin=0x6001;
    if(step){
        target=tabTarget(nodes,screen,view,origin,step);
        if(target){
            // Position first. The next DirectInput poll supplies one click.
            pending.sample(screen,GetTickCount(),true,false);
            pending.target=target;
            if(verbose||combatLog){
                char msg[100];sprintf_s(msg,"tab screen=%lx step=%d target=%x",screen,step,target);log(msg);
            }
        }
    }
    if(target)origin=target;
    int offset=screen==0x5a64ac && modern?sliderOffset(origin):0;
    bool sliding=offset && !changed && (key==VK_LEFT||key==VK_RIGHT) && !frame.buttons[0];
    int index=choose(nodes,control?origin:under?hover->id:0,sliding?0:key);
    if(debug)snapshot(nodes,index,w,h,logical,false);
    if(onTab)hover=nullptr; // only native pointers may escape to the game
    if(!control)return hover;
    auto b=index<0?nullptr:nodes[index].widget;
    if(target&&(!b||b->id!=target))return nullptr;
    if(!b){
        if(verbose && key){
            char msg[100];sprintf_s(msg,"focus empty screen=%lx count=%d key=%d",screen,list->count,key);log(msg);
        }
        return hover;
    }
    if((verbose||(combatLog&&screen==0x5a6e3f))&&(changed||selected!=b->id||key)){
        char msg[128];sprintf_s(msg,"focus screen=%lx id=%x count=%d key=%d center=%d,%d",
            screen,b->id,list->count,key,b->cx(),b->cy());log(msg);
    }
    current=screen;selected=saved->id=b->id;
    if(!key && (hover==b||(onTab&&b==&tab)))return hover;
    // A real pointer may move through a gap or drag. Keep the visual focus
    // without turning an empty mouse hit into a click.
    if(!target && !key && (physical||moved||frame.buttons[0]||frame.buttons[1])){
        if(!under)b->hot=1;
        return hover;
    }
    int targetX=b->cx();
    if(sliding && b->id==origin && *reinterpret_cast<Widget**>(view+offset)==b){
        float value=*reinterpret_cast<float*>(reinterpret_cast<BYTE*>(b)+0x64);
        if(std::isfinite(value)&&value>=0 && value<=100){
            float next=std::clamp(value+(key==VK_RIGHT?5.f:-5.f),0.f,100.f);
            targetX=b->x+int(std::lround(b->w*next/100.f));
            adjust=true;
            if(verbose){
                char msg[100];sprintf_s(msg,"slider id=%x value=%.2f request=%.2f",origin,value,next);log(msg);
            }
        }
    }
    int px=w/2+MulDiv(targetX-w/2,h,logical);
    int py=h/2+MulDiv(b->cy()-h/2,h,logical);
    *reinterpret_cast<int*>(view+0x5c)=targetX;
    *reinterpret_cast<int*>(view+0x60)=b->cy();
    if(scaled){*(short*)0x61fa6c=short(px);*(short*)0x61fa6e=short(py);}
    RECT rect{};
    if(GetClientRect(GetActiveWindow(),&rect)&&rect.right&&rect.bottom)
        virt={MulDiv(px,rect.right,w),MulDiv(py,rect.bottom,h)};
    if(b==&tab)return nullptr;
    return native(list,std::clamp(targetX,b->x,b->x+b->w-1),b->cy());
}
}
