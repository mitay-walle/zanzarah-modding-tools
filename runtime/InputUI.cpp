// Foundation UI Kit view. No hooks or device state in the managed renderer.
#include <windows.h>
#include <cstdio>
#include "InputGraph.h"
#using <System.dll>
#using <System.Web.Extensions.dll>
#using <System.Drawing.dll>
#using "ZanUI.dll"
using namespace System;
using namespace System::IO;
using namespace System::Drawing;
using namespace ZanUI;

static String^ tr(String^ key){
    return Game::Translate("gamepad",key,key);
}
static Node^ label(String^ text,int width){
    auto node=gcnew Node();
    node->type="text";node->text=text;node->width=width;
    node->font=width?"FNT003":"FNT000";
    if(!width)node->align="left";
    return node;
}
// Routes are supplied with the illustration in its 208-unit coordinate space.
// Each slot addresses the original physical control, independent of its binding.
public ref class Leader {
public:
    int slot,x,y;
    array<array<int>^>^ via;
};
ref class Placement {
public:
    System::Drawing::Rectangle pad;
    int labels,rows;
    array<int>^ centers=gcnew array<int>(18);
    void connect(Graphics^ g,array<Leader^>^ routes,int top){
        if(rows!=18)throw gcnew InvalidDataException("Missing guide rows");
        float scale=pad.Width/208.f;
        auto shadow=gcnew Pen(Color::FromArgb(14,22,32),2.1f);
        auto ink=gcnew Pen(Color::FromArgb(160,205,202),0.9f);
        auto marker=gcnew SolidBrush(Color::FromArgb(255,230,167));
        auto path=gcnew Drawing2D::GraphicsPath();
        try{
            g->SmoothingMode=Drawing2D::SmoothingMode::AntiAlias;
            shadow->LineJoin=Drawing2D::LineJoin::Round;
            ink->LineJoin=Drawing2D::LineJoin::Round;
            for(int i=0;i<rows;i++){
                auto route=routes[i];
                auto p=PointF(pad.X+route->x*scale,top+route->y*scale);
                path->StartFigure();
                for(int j=0;j<route->via->Length;j++){
                    auto bend=route->via[j];
                    // Align the final segment with the actual UI Kit row after rounding.
                    float y=j+1==route->via->Length?float(centers[i]):top+bend[1]*scale;
                    auto q=PointF(pad.X+bend[0]*scale,y);
                    path->AddLine(p,q);p=q;
                }
                float edge=i<9?pad.Left-2.f:pad.Right+2.f;
                path->AddLine(p,PointF(edge,float(centers[i])));
            }
            g->DrawPath(shadow,path);
            g->DrawPath(ink,path);
            for each(auto route in routes){
                float x=pad.X+route->x*scale,y=top+route->y*scale;
                g->DrawEllipse(shadow,x-2.f,y-2.f,4.f,4.f);
                g->FillEllipse(marker,x-2.f,y-2.f,4.f,4.f);
            }
        }finally{delete path;delete marker;delete ink;delete shadow;}
    }
    void record(Node^ widget,System::Drawing::Rectangle box){
        if(widget->id=="controller")pad=box;
        if(widget->type=="text")++labels;
        if(widget->type=="row" && widget->group=="binding")centers[rows++]=box.Top+box.Height/2;
    }
};
extern "C" __declspec(dllexport) int __cdecl ZanInputLayout(HDC dc,float scale,int page,const char** actions,char* report){
    try{
        auto root=Path::GetFullPath(Path::Combine(AppDomain::CurrentDomain->BaseDirectory,".."));
        auto folder=Path::Combine(root,"Configs\\ZanUI");
        auto window=Node::Parse(File::ReadAllText(Path::Combine(folder,"Gamepad.json")));
        auto locale=tr("locale");
        window->codePage=locale=="ru"||locale=="uk"?1251:1252;
        auto caps=gcnew array<String^>{"LS","L3","LT","LB",tr("up"),tr("right"),tr("down"),tr("left"),"View",
            "RS","R3","RT","RB","A","B","X","Y","Start"};
        auto file=Path::Combine(folder,"Gamepad.lines.json");
        array<Leader^>^ routes=nullptr;
        if(File::Exists(file)){
            auto json=gcnew System::Web::Script::Serialization::JavaScriptSerializer();
            routes=json->Deserialize<array<Leader^>^>(File::ReadAllText(file));
            if(routes->Length!=18)throw gcnew InvalidDataException("Expected 18 control labels");
        }
        auto skin=gcnew Skin(root);
        try{
            auto ui=gcnew Renderer(skin,window);
            for each(auto id in gcnew array<String^>{"title","tabs","close"})ui->Find(id)->text=tr(id);
            auto tabs=ui->Find("pages");
            tabs->options=actions[18]?gcnew array<String^>{tr("amy"),tr("fairy"),tr("menu"),tr("dialogue")}:
                gcnew array<String^>{tr("amy"),tr("fairy"),tr("menu")};
            tabs->width=actions[18]?712:576;
            tabs->value=page;
            auto encoding=System::Text::Encoding::GetEncoding(window->codePage);
            int compact=0;
            for(int col=0;col<2;col++){
                auto column=ui->Find(col?"right":"left");
                column->children=gcnew array<Node^>(9);
                for(int i=0;i<9;i++){
                    int index=col*9+i;
                    int k=routes?routes[index]->slot:index;
                    auto row=gcnew Node();row->type="row";row->gap=6;
                    auto key=label(caps[k],68);
                    auto action=label(tr(gcnew String(actions[k])),0);
                    for each(auto item in gcnew array<Node^>{key,action}){
                        int width=0;
                        auto frames=skin->Get(item->font)->Frames;
                        for each(unsigned char b in encoding->GetBytes(item->text))
                            if(b>=32&&b-32<frames->Count)width+=frames[b-32].Width;
                        if(width>(item==key?68:column->width-74)){item->font="FNT002";compact++;}
                    }
                    row->group="binding";
                    row->children=routes&&!col?gcnew array<Node^>{action,key}:gcnew array<Node^>{key,action};
                    column->children[i]=row;
                }
            }
            auto where=gcnew Placement();
            ui->Painted=gcnew Action<Node^,System::Drawing::Rectangle>(where,&Placement::record);
            auto g=Graphics::FromHdc(IntPtr(dc));
            try{
                g->Clear(Color::Black);
                g->ScaleTransform(scale,scale);
                ui->Render(g,System::Drawing::Rectangle(0,0,window->width,window->height),Point(-1,-1));
                auto r=where->pad;
                if(where->labels!=40||r.Width<1||r.Height<1)throw gcnew InvalidDataException("Incomplete gamepad layout");
                auto image=Image::FromFile(Path::Combine(folder,"Gamepad.png"));
                try{
                    int h=r.Width*image->Height/image->Width;
                    g->InterpolationMode=Drawing2D::InterpolationMode::HighQualityBicubic;
                    g->DrawImage(image,System::Drawing::Rectangle(r.X,r.Y+(r.Height-h)/2,r.Width,h));
                    if(routes)where->connect(g,routes,r.Y+(r.Height-h)/2);
                    sprintf_s(report,96,"layout locale=%s ZanUI rows=18 compact=%d image=%dx%d lines=%d",
                        locale=="ru"?"ru":locale=="uk"?"uk":"en",compact,r.Width,h,routes?where->rows:0);
                }finally{delete image;}
            }finally{delete g;}
        }finally{delete skin;}
        return 1;
    }catch(Exception^ e){
        Game::Log(e->ToString());strcpy_s(report,96,"layout ZanUI failed");return 0;
    }
}

// The pinned ZanUI build exposes Renderer.Key but keeps the active settings
// renderer private. Read that existing instance and invalidate its cached layer.
using namespace System::Reflection;
ref class SettingsFocus abstract sealed {
public:
    static initonly FieldInfo^ active=Game::typeid->GetField("ui",BindingFlags::NonPublic|BindingFlags::Static);
    static initonly FieldInfo^ dirty=Game::typeid->GetField("dirty",BindingFlags::NonPublic|BindingFlags::Static);
    static initonly FieldInfo^ visible=Game::typeid->GetField("visible",BindingFlags::NonPublic|BindingFlags::Static);
    static initonly FieldInfo^ hits=Renderer::typeid->GetField("hits",BindingFlags::NonPublic|BindingFlags::Instance);
    static initonly FieldInfo^ focus=Renderer::typeid->GetField("focus",BindingFlags::NonPublic|BindingFlags::Instance);
    static initonly MethodInfo^ selectable=Renderer::typeid->GetMethod("Selectable",BindingFlags::NonPublic|BindingFlags::Instance);
    // Renderer paints a scroll row before its contents, and floating windows
    // after their parent. Restrict Key to the front window for this call only.
    static System::Collections::ArrayList^ controls(System::Collections::IList^ list){
        auto result=gcnew System::Collections::ArrayList();
        if(!list->Count)return result;
        auto t=list[0]->GetType();
        auto rect=t->GetField("rect"),full=t->GetField("full"),drag=t->GetField("drag");
        auto adjust=t->GetField("adjust"),view=t->GetField("view"),row=t->GetField("row");
        int first=0;
        for(int i=2;i<list->Count;i++){
            if(!safe_cast<bool>(drag->GetValue(list[i]))||adjust->GetValue(list[i]))continue;
            // Floating() emits the frame, collapse button, then the title drag.
            auto title=safe_cast<System::Drawing::Rectangle>(full->GetValue(list[i]));
            auto frame=safe_cast<System::Drawing::Rectangle>(full->GetValue(list[i-2]));
            if(title.X==frame.X+42&&title.Y==frame.Y+2&&title.Width==frame.Width-80)first=i-1;
        }
        for(int i=first;i<list->Count;i++){
            auto hit=list[i];
            if(safe_cast<bool>(drag->GetValue(hit))&&!adjust->GetValue(hit))continue;
            auto v=view->GetValue(hit);
            int index=safe_cast<int>(row->GetValue(hit));
            if(v && index>=0){
                auto node=safe_cast<Node^>(v->GetType()->GetField("node")->GetValue(v));
                if(node->type=="scrollRect" && index<node->children[0]->children->Length){
                    auto child=node->children[0]->children[index];
                    if(child->type=="title"||child->type=="separator"||child->type=="text")continue;
                }
                // A toggle and its scroll row share one focus rectangle.
                if(i+1<list->Count && view->GetValue(list[i+1])==v &&
                   rect->GetValue(hit)->Equals(rect->GetValue(list[i+1])))continue;
            }
            result->Add(hit);
        }
        return result;
    }
    static initonly FieldInfo^ popup=Renderer::typeid->GetField("popup",BindingFlags::NonPublic|BindingFlags::Instance);
    // Menu and Overview both use the UI Kit pages node. Require its entire
    // button row in the foreground hit list before activating a page.
    static void turn(Renderer^ ui,System::Collections::ArrayList^ hits,int step){
        if(!hits->Count||popup->GetValue(ui))return;
        auto pages=ui->Find("pages");
        if(pages->type!="tabs"||pages->hidden)return;
        int count=pages->options->Length;
        if(count<2)return;
        auto rect=hits[0]->GetType()->GetField("rect");
        int run=0;
        System::Drawing::Rectangle prev;
        for(int i=0;i<hits->Count;i++){
            auto r=safe_cast<System::Drawing::Rectangle>(rect->GetValue(hits[i]));
            if(r.Height!=36||r.Width>124||!safe_cast<bool>(selectable->Invoke(ui,gcnew array<Object^>{hits[i]}))){
                run=0;continue;
            }
            run=run&&prev.Right==r.Left&&prev.Y==r.Y&&prev.Width==r.Width?run+1:1;
            prev=r;
            if(run==count){
                int page=(pages->value+count+step)%count;
                focus->SetValue(ui,rect->GetValue(hits[i+1-count+page]));
                ui->Key(13);
                Game::Log(String::Format("Gamepad tab={0}",pages->value));
                return;
            }
        }
    }
    static initonly FieldInfo^ keys=Renderer::typeid->GetField("keys",BindingFlags::NonPublic|BindingFlags::Instance);
};
extern "C" __declspec(dllexport) int __cdecl ZanInputFocus(int x,int y,int key,int click,int cancel,int control,int step,NavPanel* panel){
    try{
        if(!SettingsFocus::active||!SettingsFocus::dirty||!SettingsFocus::keys)return 0;
        auto ui=dynamic_cast<Renderer^>(SettingsFocus::active->GetValue(nullptr));
        if(!ui){
            if(!SettingsFocus::visible||!safe_cast<bool>(SettingsFocus::visible->GetValue(nullptr)))return 0;
            if(click && System::Drawing::Rectangle(476,3,36,29).Contains(x+320,y+240)){
                Game::Input(x,y,true,false,0);
                Game::Input(x,y,false,false,0);
                return 1;
            }
            return 2;
        }
        bool init=control&&!safe_cast<bool>(SettingsFocus::keys->GetValue(ui));
        if(!init&&!key&&!click&&!cancel&&!step&&!panel)return 1;
        auto all=safe_cast<System::Collections::IList^>(SettingsFocus::hits->GetValue(ui));
        auto hits=SettingsFocus::controls(all);
        if(init||key||click||cancel||step){
            auto original=gcnew System::Collections::ArrayList(all);
            try{
                all->Clear();
                for each(Object^ item in hits)all->Add(item);
                if(init)ui->Key(0);
                if(step)SettingsFocus::turn(ui,hits,step);
                else if(key||click||cancel)ui->Key(cancel?27:click?13:key);
            }finally{
                all->Clear();
                for each(Object^ item in original)all->Add(item);
            }
            // Finish gamepad transitions through Game, including off-screen.
            if(click||cancel)Game::Input(x,y,false,false,0);
            SettingsFocus::dirty->SetValue(nullptr,true);
        }
        // Observe the active renderer only. Calling Key on speculative edges
        // could change settings, scroll the list or invoke an action.
        if(panel && SettingsFocus::hits && SettingsFocus::focus && SettingsFocus::selectable){

            auto focus=safe_cast<System::Drawing::Rectangle>(SettingsFocus::focus->GetValue(ui));
            auto views=gcnew System::Collections::ArrayList();
            for each(Object^ item in hits){
                if(panel->count>=512)break;
                if(!safe_cast<bool>(SettingsFocus::selectable->Invoke(ui,gcnew array<Object^>{item})))continue;
                auto t=item->GetType();
                auto r=safe_cast<System::Drawing::Rectangle>(t->GetField("rect")->GetValue(item));
                auto view=t->GetField("view")->GetValue(item);
                int group=0;
                if(view)group=1+(views->Contains(view)?views->IndexOf(view):views->Add(view));
                int axis=t->GetField("adjust")->GetValue(item)?
                    (safe_cast<bool>(t->GetField("vertical")->GetValue(item))?2:1):0;
                if(r.Equals(focus))panel->focus=panel->count;
                NavBox box={r.X-320,r.Y-240,r.Width,r.Height,axis,group,safe_cast<int>(t->GetField("row")->GetValue(item))};
                panel->boxes[panel->count++]=box;
            }
        }
        return 1;
    }catch(Exception^ e){Game::Log(e->Message);return 1;}
}
