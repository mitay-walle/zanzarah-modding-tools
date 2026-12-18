#include <windows.h>
#include <ddraw.h>
#using <System.dll>
#using "ZanUI.dll"
using namespace ZanUI;

// Steam 743506, invoked by the settings screen before its software cursor.
// Same current DirectDraw surface as the game raster blitter at 5075f7.
static bool failed=false;
extern "C" __declspec(dllexport) int __cdecl ZanFrame(int* view,int draw){
    if(!view && draw>=2 && draw<=5 && !failed){
        char* context=*(char**)0x61af20;
        int* raster=*(int**)0x607580;
        if(!context || !raster)return 0;
        IDirectDrawSurface7* surface=*(IDirectDrawSurface7**)(context+(int)raster+4);
        HDC dc=nullptr;
        if(!surface || FAILED(surface->GetDC(&dc)))return 0;
        DWORD pid=0;GetWindowThreadProcessId(GetForegroundWindow(),&pid);
        try{
            try{return Game::Modal(System::IntPtr(dc),raster[3],raster[4],draw,pid==GetCurrentProcessId());}
            finally{surface->ReleaseDC(dc);}
        }catch(System::Exception^ e){Game::Log(e->Message);return 0;}
    }
    // A null view with a native button is an optional UI Kit paint request.
    // Older bridges reject it, so the caller still draws its native control.
    if(!view && (unsigned)draw>=65536 && !failed){
        int* btn=(int*)draw;
        char* text=(char*)btn[0x38/4];
        if(!text || !*text || btn[9]<0)return 0;
        int n=(int)strnlen(text,256);
        if(n==256)return 0;
        char* context=*(char**)0x61af20;
        int* raster=*(int**)0x607580;
        if(!context || !raster)return 0;
        IDirectDrawSurface7* surface=*(IDirectDrawSurface7**)(context+(int)raster+4);
        HDC dc=nullptr;
        if(!surface || FAILED(surface->GetDC(&dc)))return 0;
        try{
            try {
                auto label=gcnew System::String(text,0,n,System::Text::Encoding::GetEncoding(1251));
                return Game::Button(System::IntPtr(dc),raster[3],raster[4],*(int*)0x61fa68!=0,
                    btn[5],btn[6],btn[7],btn[8],label,((char*)btn)[4]!=0)?1:0;
            }finally{surface->ReleaseDC(dc);}
        }catch(System::Exception^ e){Game::Log(e->Message);return 0;}
    }
    if(failed || !view || (unsigned)view[0x100/4]>1)return 0;
    int* viewport=(int*)view[0x48/4];
    if(!viewport)return 0;
    int w=viewport[0x910/4], h=viewport[0x914/4];
    if(w<640 || h<480 || w>16384 || h>16384)return 0;
    try {
        if(!draw){
            DWORD pid=0;GetWindowThreadProcessId(GetForegroundWindow(),&pid);
            if(pid!=GetCurrentProcessId())return 0;
            return Game::Input(view[0x5c/4]-w/2,view[0x60/4]-h/2,
                (GetAsyncKeyState(VK_LBUTTON)&0x8000)!=0,(GetAsyncKeyState(VK_ESCAPE)&0x8000)!=0,0);
        }
        char* context=*(char**)0x61af20;
        if(!context)return 0;
        IDirectDrawSurface7* surface=*(IDirectDrawSurface7**)(context+*(int*)0x607580+4);
        HDC dc=nullptr;
        if(!surface || FAILED(surface->GetDC(&dc))){failed=true;Game::Log("No DirectDraw DC");return 0;}
        try {Game::Paint(System::IntPtr(dc),w,h,*(int*)0x61fa68!=0);}
        finally {surface->ReleaseDC(dc);}
    }catch(System::Exception^ e){failed=true;Game::Log(e->Message);}
    return 0;
}

// Render both focus states before entering the synchronous save guard.
// No managed code or game render callbacks are required during input.
#using <System.Drawing.dll>
extern "C" __declspec(dllexport) int __cdecl ZanRecovery(HDC cancel,HDC load,int scale,int lang,
 const wchar_t* message,const wchar_t* accept,const wchar_t* decline){
 using namespace System;
 using namespace System::Drawing;
 try{
  auto lines=(gcnew String(message))->Split(gcnew array<String^>{"\r\n"},StringSplitOptions::RemoveEmptyEntries);
  if(lines->Length<2||lines->Length>14||scale<1||scale>4)return 0;
  auto path=IO::Path::GetFullPath(IO::Path::Combine(AppDomain::CurrentDomain->BaseDirectory,".."));
  auto skin=gcnew Skin(path);
  int height=0;
  try{
   auto window=gcnew Node();
   window->type="window";window->width=560;
   window->pad=32;window->gap=0;window->codePage=lang?1251:1252;
   auto children=gcnew Collections::Generic::List<Node^>();
   auto title=gcnew Node();title->type="title";title->height=38;
   title->font="FNT001";
   title->text=lang==1?"Не хватает данных модов":lang==2?"Бракує даних модів":"Missing mod content";
   auto spacer=gcnew Node();spacer->type="column";spacer->height=30;children->Add(spacer);
   auto heading=gcnew Node();heading->type="column";heading->opacity=0;
   heading->width=560;heading->height=38;heading->codePage=window->codePage;
   heading->children=gcnew array<Node^>{title};
   String^ bodyFont="FNT002";
   auto frames=skin->Get(bodyFont)->Frames;
   const int leading=16;
   auto enc=System::Text::Encoding::GetEncoding(window->codePage);
   height=64+30+44+16;
   bool warnings=false;
   for(int index=0;index<lines->Length;++index){
    String^ text=lines[index];
    bool slot=index==0||index==lines->Length-1;
    int split=text->IndexOf("UID ",StringComparison::Ordinal);
    if(split>=0){
     auto label=text->Substring(0,split)->Trim();
     if(label->Length){
      auto category=gcnew Node();category->type="richText";category->font=bodyFont;category->height=leading;
      category->align="left";category->text="[color=#E7C28A]"+label+":[/color]";
      children->Add(category);height+=leading;
     }
     auto group=gcnew Node();group->type="row";group->height=leading;group->gap=0;
     auto indent=gcnew Node();indent->type="column";indent->width=24;
     auto ids=gcnew Node();ids->type="text";ids->font=bodyFont;ids->align="left";ids->text="- "+text->Substring(split);
     group->children=gcnew array<Node^>{indent,ids};children->Add(group);height+=leading;
     continue;
    }
    if((!slot&&!warnings)||index==lines->Length-1){
     auto space=gcnew Node();space->type="column";space->height=8;children->Add(space);height+=8;
     warnings=true;
    }
    auto remaining=text;
    while(remaining->Length){
     int pixels=0,end=0,space=-1;
     for each(unsigned char c in enc->GetBytes(remaining)){
      int advance=c>=32 && c-32<frames->Count?frames[c-32].Width:0;
      if(pixels+advance>452){if(space>0)end=space;break;}
      if(c==32)space=end;
      pixels+=advance;++end;
     }
     if(!end)return 0;
     auto line=gcnew Node();line->type="richText";line->font=bodyFont;line->height=leading;line->align="left";
     auto part=remaining->Substring(0,end)->TrimEnd();
     line->text=!slot?"[color=#FF8080]"+part+"[/color]":
      System::Text::RegularExpressions::Regex::Replace(part,lang?"Слот [0-9]+":"Slot [0-9]+","[color=#8EDFE3]$0[/color]");
     children->Add(line);height+=leading;
     remaining=remaining->Substring(end)->TrimStart();
    }
   }
   if(height>462)return 0;
   // Keep the text clear of the decorative branch on the left border.
   auto body=gcnew Node();body->type="column";body->gap=0;body->width=452;
   body->children=children->GetRange(1,children->Count-1)->ToArray();
   auto inset=gcnew Node();inset->type="column";inset->width=22;
   auto content=gcnew Node();content->type="row";content->gap=0;content->height=height-154;
   content->children=gcnew array<Node^>{inset,body};
   children->Clear();children->Add(spacer);children->Add(content);
   auto gap=gcnew Node();gap->type="column";gap->height=16;children->Add(gap);
   auto row=gcnew Node();row->type="row";row->height=44;row->gap=16;
   row->children=gcnew array<Node^>(2);children->Add(row);
   for(int i=0;i<2;++i){
    auto button=gcnew Node();button->type="button";button->text=gcnew String(i?accept:decline);
    button->action=i?"1":"0";row->children[i]=button;
   }
   window->height=height;window->children=children->ToArray();
   auto renderer=gcnew Renderer(skin,window);
   auto headingRenderer=gcnew Renderer(skin,heading);
   for(int i=0;i<2;++i){
    auto g=Graphics::FromHdc(IntPtr(i?load:cancel));
    try{
     g->Clear(Color::Black);g->ScaleTransform((float)scale,(float)scale);
     renderer->Render(g,System::Drawing::Rectangle(0,0,560,window->height),Point(i?400:150,window->height-50));
     auto state=g->Save();
     g->TranslateTransform(0.0f,9.0f);
     headingRenderer->Render(g,System::Drawing::Rectangle(0,0,560,38),Point(-1,-1));
     g->Restore(state);
     auto ink=gcnew Pen(Color::FromArgb(176,193,166,111),1.0f);
     try{
      g->DrawLine(ink,48,53,512,53);
     }finally{delete ink;}
    }finally{delete g;}
   }
  }finally{delete skin;}
  return height;
 }catch(Exception^ e){Game::Log(e->Message);return 0;}
}
