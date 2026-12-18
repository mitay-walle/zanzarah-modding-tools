// Optional Steam 743506 state service. Native game saves are opened read-only.
#define ZANSTATE_BUILD
#define NOMINMAX
#include "ZanState.h"
#include <windows.h>
#include <bcrypt.h>
#include <string>
#include <map>
#include <vector>
#include <algorithm>
#include <stdexcept>
#include <cstring>
#include <sstream>
#include <charconv>
#pragma comment(lib,"bcrypt.lib")
using namespace std;
namespace {
constexpr size_t limit=1024*1024;
struct Record { unsigned version=0; map<string,string> values; };
using Store=map<string,Record>;
Store stores[2];
map<string,unsigned> accepted[2];
bool active=false,globalReady=false,busy=false,migrating=false;
int upgradeScope=-1;
string upgradeOwner;
vector<ZanListener> listeners;
void check(bool b){if(!b)throw runtime_error("invalid state");}
bool token(const char* s){
 if(!s||!*s||strlen(s)>64)return false;
 return strspn(s,"abcdefghijklmnopqrstuvwxyz0123456789-_.")==strlen(s);
}
bool valid(const string& s){
 return s.size()<=16384 && s.find('\0')==string::npos &&
  (s.empty()||MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.data(),(int)s.size(),nullptr,0)>0);
}
wstring gameRoot(){
 wchar_t buf[MAX_PATH]; DWORD n=GetModuleFileNameW(nullptr,buf,MAX_PATH);
 check(n>0&&n<MAX_PATH);
 wstring root(buf,n);
 root.resize(root.find_last_of(L'\\'));
 root.resize(root.find_last_of(L'\\'));
 return root;
}
wstring file(int slot,const wchar_t* ext){
 auto root=gameRoot();
 wchar_t name[24];
 if(slot<0)return root+L"\\Save\\ZanGlobals.zmod";
 check(slot<=9999);
 swprintf_s(name,L"\\Save\\_%04d.",slot);
 return root+name+ext;
}
void log(int eventId,int slot,const char* result){
 wchar_t path[MAX_PATH];
 DWORD n=GetModuleFileNameW(nullptr,path,MAX_PATH);
 if(!n||n>=MAX_PATH)return;
 auto slash=wcsrchr(path,L'\\');
 if(!slash||slash-path>MAX_PATH-20)return;
 wcscpy_s(slash+1,MAX_PATH-(slash+1-path),L"ZanState.log");
 FILE* f=nullptr;
 if(!_wfopen_s(&f,path,L"ab")){
  SYSTEMTIME now;GetLocalTime(&now);
  fprintf(f,"%04u-%02u-%02u %02u:%02u:%02u event=%d slot=%d %s\n",now.wYear,now.wMonth,now.wDay,now.wHour,now.wMinute,now.wSecond,eventId,slot,result);
  fclose(f);
 }
}
string readFile(const wstring& path,DWORD bound,bool optional=false,bool deployed=false){
 HANDLE h=CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,deployed?FILE_ATTRIBUTE_NORMAL:FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
 if(h==INVALID_HANDLE_VALUE){if(optional&&(GetLastError()==ERROR_FILE_NOT_FOUND||(deployed&&GetLastError()==ERROR_PATH_NOT_FOUND)))return {};check(false);}
 string s;
 try{
  BY_HANDLE_FILE_INFORMATION info={};
  check(GetFileInformationByHandle(h,&info)&&!(info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT)&&!info.nFileSizeHigh&&info.nFileSizeLow>0&&info.nFileSizeLow<=bound);
  s.resize(info.nFileSizeLow);
  DWORD got=0;check(ReadFile(h,s.data(),(DWORD)s.size(),&got,nullptr)&&got==s.size());
 }catch(...){CloseHandle(h);throw;}
 CloseHandle(h);return s;
}
string sha(const string& s){
 string result(32,0);BCRYPT_ALG_HANDLE alg=nullptr;
 check(BCryptOpenAlgorithmProvider(&alg,BCRYPT_SHA256_ALGORITHM,nullptr,0)==0);
 auto status=BCryptHash(alg,nullptr,0,(PUCHAR)s.data(),(ULONG)s.size(),(PUCHAR)result.data(),32);
 BCryptCloseAlgorithmProvider(alg,0);check(status==0);return result;
}
string identity(int slot){
 if(slot<0)return string(32,0);
 auto data=readFile(file(slot,L"dat"),64*1024*1024);
 check(data.size()>=64&&!memcmp(data.data(),"\x08\0\0\0Funatics",12));
 return sha(data);
}
string encode(const Store& db){
 string body;
 auto number=[&](unsigned n){body.append((const char*)&n,4);};
 auto text=[&](const string& s){number((unsigned)s.size());body+=s;check(body.size()<=limit-68);};
 check(db.size()<=256);number((unsigned)db.size());
 for(const auto& [owner,r]:db){
  text(owner);number(r.version);check(r.values.size()<=1024);number((unsigned)r.values.size());
  for(const auto& [k,v]:r.values){text(k);text(v);}
 }
 check(body.size()<=limit-68);return body;
}
Store decode(const string& s,const string& id){
 Store db;
 if(s.empty())return db;
 check(s.size()>=72&&s.substr(0,4)=="ZMS1"&&s.substr(36,32)==sha(s.substr(4,32)+s.substr(68)));
 if(s.substr(4,32)!=id)return db; // A slot was replaced outside the mod manager.
 size_t at=68;
 auto number=[&](){unsigned n;check(at+4<=s.size());memcpy(&n,s.data()+at,4);at+=4;return n;};
 auto text=[&](){unsigned n=number();check(n<=16384&&at+n<=s.size());at+=n;return s.substr(at-n,n);};
 unsigned count=number();check(count<=256);
 while(count--){
  auto owner=text();check(token(owner.c_str())&&valid(owner)&&!db.count(owner));
  Record& r=db[owner];r.version=number();unsigned n=number();check(n<=1024&&r.version);
  while(n--){
   auto k=text(),v=text();check(token(k.c_str())&&valid(k)&&valid(v)&&!r.values.count(k));
   r.values.emplace(k,v);
  }
 }
 check(at==s.size());return db;
}
void persist(int slot,const Store& db){
 const auto path=file(slot,L"zmod"),temp=path+L".tmp."+to_wstring(GetCurrentProcessId());
 auto id=identity(slot);
 const auto old=readFile(path,limit,true);
 if(old.empty()&&db.empty())return;
 if(!old.empty())decode(old,id); // Never overwrite an unreadable companion.
 const string body=encode(db),s="ZMS1"+id+sha(id+body)+body;
 if(old==s)return;
 HANDLE h=CreateFileW(temp.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
 check(h!=INVALID_HANDLE_VALUE);
 DWORD n=0;bool ok=WriteFile(h,s.data(),(DWORD)s.size(),&n,nullptr)&&n==s.size()&&FlushFileBuffers(h);
 CloseHandle(h);
 try{
  check(ok&&readFile(path,limit,true)==old&&identity(slot)==id);
  check(MoveFileExW(temp.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)!=0);
 }catch(...){DeleteFileW(temp.c_str());throw;}
}
Store& get(int scope,const char* owner){
 check(token(owner)&&strcmp(owner,"foundation.npc")&&(scope==ZAN_GLOBAL||(scope==ZAN_SLOT&&active)));
 if(migrating)check(scope==upgradeScope&&owner==upgradeOwner);
 if(scope==ZAN_GLOBAL&&!globalReady){
  stores[1]=decode(readFile(file(-1,L""),limit,true),identity(-1));globalReady=true;
 }
 return stores[scope];
}
// Read the same Steam scene-change prefix as the Save Games progress reader.
// Type 6 stores a placed NPC's trigger and modifier. Last assignment wins.
using Modifiers=map<pair<int,int>,int>;
struct NpcChange { int scene; unsigned trigger; size_t countAt,at; };
Modifiers savedModifiers(int slot,size_t* cards=nullptr,string* snapshot=nullptr,vector<NpcChange>* changesOut=nullptr){
 string data=readFile(file(slot,L"dat"),64*1024*1024);
 check(data.size()>=64&&!memcmp(data.data(),"\x08\0\0\0Funatics",12));
 size_t pos=28;
 auto take=[&](size_t size){
  check(size<=data.size()-pos);
  auto p=data.data()+pos;pos+=size;return p;
 };
 auto word=[&](){unsigned n;memcpy(&n,take(4),4);return n;};
 auto text=[&](){auto n=word();check(n<=1024);return string(take(n),n);};
 text();text();take(8);text();take(8);check(word()==8);take(8);
 auto count=word();check(count<=10000);
 Modifiers result;
 const unsigned sizes[]={4,4,8,4,4,20,8};
 while(count--){
  const auto name=text();
  int scene=-1;
  if((name.size()==7||(name.size()==8&&!name[7]))&&!_strnicmp(name.data(),"sc_",3)){
   auto end=name.data()+7;
   auto r=from_chars(name.data()+3,end,scene);
   check(r.ec==errc{}&&r.ptr==end);
  }
  auto countAt=pos;auto changes=word();check(changes<=100000);
  while(changes--){
   const auto type=word();check(type<7);
   if(type!=6||scene<0){take(sizes[type]);continue;}
   unsigned trigger=word();int modifier=(int)word();
   if(trigger<=65535){
    result[{scene,(int)trigger}]=modifier;
    if(changesOut)changesOut->push_back({scene,trigger,countAt,pos-12});
   }
   check(result.size()<=100000);
  }
 }
 if(cards){*cards=pos;snapshot->swap(data);}
 return result;
}
// CardId is column 4 in each Steam inventory table. A UID alone is
// insufficient when another mod has reused the row or changed its card.
map<unsigned,unsigned> cardTable(int type){
 const wchar_t* tables[]={L"04",L"03",L"01",L"05"};
 const auto data=readFile(gameRoot()+L"\\Data\\_fb0x"+tables[type]+L".fbs",32*1024*1024,false,true);
 size_t pos=0;
 auto word=[&](){check(data.size()-pos>=4);unsigned n;memcpy(&n,data.data()+pos,4);pos+=4;return n;};
 map<unsigned,unsigned> table;
 auto count=word();check(count>0&&count<=65536);
 while(count--){
  const auto uid=word(),fields=word();check(fields>=2&&fields<=128);
  for(unsigned i=0;i<fields;++i){
   const auto t=word(),column=word(),size=word();check(size<=data.size()-pos);
   if(column==4&&type!=3){
    check(t==1&&size==4);
    check(table.emplace(uid,word()).second);
   }else pos+=size;
  }
  if(type==3)check(table.emplace(uid,uid).second);
  check(table.count(uid));
 }
 check(pos==data.size());return table;
}
struct Card {
 size_t begin,end;
 unsigned index,type;
 bool lost;
};
unsigned get32(const string& s,size_t p){
 check(p<=s.size()&&s.size()-p>=4);unsigned n;memcpy(&n,s.data()+p,4);return n;
}
void put32(string& s,size_t p,unsigned n){check(p+4<=s.size());memcpy(s.data()+p,&n,4);}
struct Losses { unsigned long long items=0; unsigned spells=0,fairies=0,npcs=0;
 vector<wstring> ids[4];
 void add(unsigned type,unsigned uid){
  wchar_t text[12];swprintf_s(text,L"%08X",uid);
  auto& list=ids[type];
  if(list.size()<3&&find(list.begin(),list.end(),text)==list.end())list.emplace_back(text);
 }
};
constexpr char npcOwner[]="foundation.npc";
using Actors=map<unsigned,unsigned>;
Actors sceneActors(int scene){
 wchar_t path[64];swprintf_s(path,L"\\Resources\\Worlds\\sc_%04d.scn",scene);
 auto data=readFile(gameRoot()+path,32*1024*1024,true,true);
 if(data.empty())return {};
 const string marker("\x0a\0\0\0[Triggers]",14);
 auto at=data.find(marker);check(at!=string::npos&&data.rfind(marker)==at);
 at+=marker.size();unsigned count=get32(data,at);at+=4;check(count<=65535);
 Actors actors;
 while(count--){
  unsigned id=get32(data,at),shape=get32(data,at+4),kind=get32(data,at+24);
  check(shape<3);
  unsigned uid=(kind==3||kind==49)?get32(data,at+28):0;
  if(!actors.emplace(id,uid).second)actors[id]=UINT_MAX; // ambiguous placement
  auto len=get32(data,at+44);check(len<=data.size());
  at+=48+size_t(len)+(shape==0?24:shape==1?16:12);check(at<=data.size());
 }
 check(at+4<data.size()&&data[at+4]=='[');return actors;
}
string npcKey(const NpcChange& c){return to_string(c.scene)+"."+to_string(c.trigger);}
void rememberActors(int slot,Store& db){
 vector<NpcChange> rows;savedModifiers(slot,nullptr,nullptr,&rows);
 map<int,Actors> scenes;
 Record record{1,{}};
 for(auto& c:rows){
  if(!scenes.count(c.scene))scenes.emplace(c.scene,sceneActors(c.scene));
  auto uid=scenes.at(c.scene)[c.trigger];
  if(uid&&uid!=UINT_MAX)record.values[npcKey(c)]=to_string(uid);
 }
 if(record.values.empty())db.erase(npcOwner);
 else db[npcOwner]=move(record);
}
void repairActors(int slot,const vector<NpcChange>& rows,Store& db,string& bytes,Losses& loss){
 auto old=db.find(npcOwner);if(old==db.end())return;
 check(old->second.version==1);
 auto& known=old->second.values;
 map<int,Actors> scenes;
 auto npcs=cardTable(3);
 map<string,bool> missing;
 vector<NpcChange> remove;
 for(auto& c:rows){
  auto key=npcKey(c);if(!known.count(key))continue;
  if(!scenes.count(c.scene))scenes.emplace(c.scene,sceneActors(c.scene));
  auto& actors=scenes.at(c.scene);
  auto uid=actors.count(c.trigger)?actors.at(c.trigger):0;
  check(uid!=UINT_MAX);
  if(!uid||to_string(uid)!=known.at(key)||!npcs.count(uid)){
   if(!missing.count(key)){
    unsigned savedUid=(unsigned)stoul(known.at(key));
    char msg[128];sprintf_s(msg,"missing NPC sc_%04d trigger=%u saved UID=%08X",c.scene,c.trigger,savedUid);
    log(6,slot,msg);loss.add(3,savedUid);
   }
   missing[key]=true;remove.push_back(c);
  }
 }
 for(auto& [key,_]:missing){known.erase(key);++loss.npcs;}
 for(auto& c:remove){
  auto n=get32(bytes,c.countAt);check(n>0);put32(bytes,c.countAt,n-1);
 }
 if(known.empty())db.erase(npcOwner);
 if(!remove.empty()){
  string clean;size_t start=0;
  for(auto& c:remove){clean.append(bytes,start,c.at-start);start=c.at+12;}
  clean.append(bytes,start,string::npos);bytes.swap(clean);
 }
}
string recoverInventory(const string& data,size_t countAt,int slot,Losses& loss){
 map<unsigned,unsigned> tables[3];
 vector<Card> cards;
 map<unsigned,unsigned> types;
 unsigned count=get32(data,countAt);check(count<=100000);
 size_t p=countAt+4;
 unsigned lost=0;map<unsigned,bool> removed;
 for(unsigned i=0;i<count;i++){
  const auto start=p;
  unsigned id=get32(data,p),index=get32(data,p+4),uid=get32(data,p+8),type=(id>>8)&255;
  check(type<=2&&types.emplace(index,type).second);
  p+=17;
  if(type==1)p+=8;
  if(type==2){p+=88;auto length=get32(data,p);check(length<=1024);p+=4+length;}
  check(p<=data.size());
  auto& table=tables[type];if(table.empty())table=cardTable(type);
  auto it=table.find(uid);
  bool missing=it==table.end()||it->second!=id;
  if(missing){
   char msg[128];sprintf_s(msg,"inventory mismatch type=%u uid=%08X saved=%u current=%d",type,uid,id>>16,it==table.end()?-1:int(it->second>>16));
   log(6,slot,msg);
   loss.add(type,uid);++lost;removed[index]=true;
   if(type==0){auto quantity=get32(data,start+12);check(quantity>0);loss.items+=quantity;}
   else if(type==1)++loss.spells;else ++loss.fairies;
  }
  cards.push_back({start,p,index,type,missing});
 }
 check(data.size()-p==408&&get32(data,p+8)==49);
 map<unsigned,bool> spells;
 map<unsigned,size_t> team;
 for(const auto& c:cards)if(c.type==2){
  // atIndex is a stable key, not the ordinal in the serialized array.
  for(int j=0;j<4;j++){
   auto key=get32(data,c.begin+53+j*4);
   if(key==UINT_MAX)continue;
   check(types.count(key)&&types.at(key)==1&&spells.emplace(key,c.lost).second);
  }
  auto slot=get32(data,c.begin+69);
  if(!c.lost&&slot!=UINT_MAX)check(slot<5&&team.emplace(slot,c.begin).second);
 }
 if(!lost)return {};
 string repaired=data;
 // Preserve remaining active fairies in order and release the orphan spells.
 unsigned rank=0;
 for(auto [slot,at]:team)put32(repaired,at+69,rank++);
 put32(repaired,countAt,count-lost);
 string out=repaired.substr(0,countAt+4);
 for(const auto& c:cards)if(!c.lost){
  if(c.type==2)for(int j=0;j<4;j++){auto at=c.begin+53+j*4;if(removed.count(get32(data,at)))put32(repaired,at,UINT_MAX);}
  if(c.type==1&&spells.count(c.index)&&spells.at(c.index))repaired[c.begin+16]=0;
  out.append(repaired,c.begin,c.end-c.begin);
 }
 out.append(repaired,p,string::npos);
 return out;
}
#pragma comment(lib,"user32.lib")
int language(){
 try{
  auto lang=readFile(gameRoot()+L"\\Configs\\Localization\\interface.txt",64,true,true);
  if(lang.compare(0,3,"\xef\xbb\xbf")==0)lang.erase(0,3);
  if(!lang.empty())return !_strnicmp(lang.c_str(),"ru",2)?1:!_strnicmp(lang.c_str(),"uk",2)?2:0;
  auto db=readFile(gameRoot()+L"\\Data\\_fb0x02.fbs",16777216,true,true);
  if(db.find("\xc7\xe0\xe3\xf0\xf3\xe7\xe8\xf2\xfc \xe8\xe3\xf0\xf3")!=string::npos)return 1;
  if(db.find("\xc7\xe0\xe2\xe0\xed\xf2\xe0\xe6\xe8\xf2\xe8 \xe3\xf0\xf3")!=string::npos)return 2;
 }catch(...){}
 return 0;
}
struct Notice {int lang,slot;wstring text,loadLabel;};
INT_PTR CALLBACK askProc(HWND w,UINT msg,WPARAM key,LPARAM param){
 if(msg==WM_INITDIALOG){
  auto& n=*(Notice*)param;
  int l=n.lang;
  auto child=[&](LPCWSTR cls,LPCWSTR title,DWORD flags,int x,int y,int width,int height,int id){
   auto h=CreateWindowExW(0,cls,title,WS_VISIBLE|WS_CHILD|flags,x,y,width,height,w,(HMENU)id,GetModuleHandleW(nullptr),nullptr);
   SendMessageW(h,WM_SETFONT,(WPARAM)GetStockObject(DEFAULT_GUI_FONT),TRUE);return h;
  };
  RECT r;GetClientRect(w,&r);
  child(L"STATIC",n.text.c_str(),SS_CENTER,12,16,r.right-24,r.bottom-62,101);
  if(n.slot>=0)child(L"BUTTON",n.loadLabel.c_str(),WS_TABSTOP,r.right/2-148,r.bottom-41,142,30,IDYES);
  HWND no=child(L"BUTTON",n.slot<0?L"OK":l==1?L"Отмена":l==2?L"Скасувати":L"Cancel",WS_TABSTOP|BS_DEFPUSHBUTTON,r.right/2+(n.slot<0?-50:6),r.bottom-41,100,30,IDNO);
  SendMessageW(w,DM_SETDEFID,IDNO,0);SetFocus(no);return FALSE;
 }
 if(msg==WM_CLOSE||msg==WM_COMMAND){
  int id=msg==WM_CLOSE?IDNO:LOWORD(key);
  if(id==IDNO||id==IDCANCEL||id==IDYES){EndDialog(w,id);return TRUE;}
 }
 return FALSE;
}
#pragma comment(lib,"gdi32.lib")
// -1: no usable client/kit. 0: explicit cancellation. 1: load the copy.
struct ChoiceFrame{
 HDC dc=CreateCompatibleDC(nullptr);
 HBITMAP image=nullptr;
 HGDIOBJ old=nullptr;
 bool init(HDC screen,int scale){
  if(!dc)return false;
  image=CreateCompatibleBitmap(screen,560*scale,462*scale);
  if(!image)return false;
  old=SelectObject(dc,image);return old!=nullptr;
 }
 ~ChoiceFrame(){if(old)SelectObject(dc,old);if(image)DeleteObject(image);if(dc)DeleteDC(dc);}
};
int kitChoice(HWND parent,const Notice& n){
 if(n.slot<0||!parent||!IsWindowVisible(parent)||!IsWindowEnabled(parent)||IsIconic(parent)||
    GetWindowThreadProcessId(parent,nullptr)!=GetCurrentThreadId()||GetActiveWindow()!=parent)return -1;
 RECT r{};if(!GetClientRect(parent,&r)||r.right<640||r.bottom<480)return -1;
 int scale=min(4L,min(r.right/640,r.bottom/480));
 auto path=gameRoot()+L"\\System\\ZanBridge.dll";
 auto bridge=GetModuleHandleW(path.c_str());
 if(!bridge){
  try{
   // Only activate the verified recovery bridge when settings have not loaded it yet.
   const char digest[]="\x82\x3c\x4a\x8d\x54\xdc\x2f\x91\x76\x6c\x89\x86\xa8\x33\xdf\x25\x85\xc5\xa4\xa4\x6f\xa1\x01\x4a\x22\xe1\x5e\x48\xfe\x95\x76\x38";
   if(sha(readFile(path,1024*1024,false,true))!=string(digest,32))return -1;
   bridge=LoadLibraryW(path.c_str());
  }catch(...){return -1;}
 }
 using Paint=int(__cdecl*)(HDC,HDC,int,int,const wchar_t*,const wchar_t*,const wchar_t*);
 auto paint=bridge?(Paint)GetProcAddress(bridge,"ZanRecovery"):nullptr;
 if(!paint)return -1;
 ChoiceFrame frames[2];auto dc=GetDC(parent);if(!dc)return -1;
 bool ok=frames[0].init(dc,scale)&&frames[1].init(dc,scale);ReleaseDC(parent,dc);
 if(!ok)return -1;
 int l=n.lang;
 int h=paint(frames[0].dc,frames[1].dc,scale,l,n.text.c_str(),n.loadLabel.c_str(),l==1?L"Отмена":l==2?L"Скасувати":L"Cancel");
 if(h<=0||h>462||GetActiveWindow()!=parent)return -1;
 int w=560*scale,height=h*scale;
 auto panel=CreateWindowExW(0,L"STATIC",L"",WS_CHILD|SS_NOTIFY,(r.right-w)/2,(r.bottom-height)/2,w,height,parent,nullptr,GetModuleHandleW(nullptr),nullptr);
 if(!panel)return -1;
 HWND priorFocus=GetFocus();
 ShowWindow(panel,SW_SHOW);SetFocus(panel);
 int selection=0,pressed=-1,result=0;
 auto draw=[&](){
  auto dst=GetDC(panel);if(!dst)return false;
  bool shown=BitBlt(dst,0,0,w,height,frames[selection].dc,0,0,SRCCOPY)!=0;
  ReleaseDC(panel,dst);return shown;
 };
 if(GetFocus()!=panel||!draw())result=-1;
 else{
  log(6,n.slot,"ZanUI recovery prompt");
  MSG m{};
  while(IsWindow(panel)){
   int status=GetMessageW(&m,nullptr,0,0);
   if(status<=0){if(status==0)PostQuitMessage((int)m.wParam);break;}
   if(m.message==WM_CLOSE){PostMessageW(m.hwnd,m.message,m.wParam,m.lParam);break;}
   if(m.message==WM_KEYDOWN){
    if(m.lParam&(1L<<30))continue;
    if(m.wParam==VK_ESCAPE)break;
    if(m.wParam==VK_RETURN||m.wParam==VK_SPACE){result=selection;break;}
    if(m.wParam==VK_LEFT||m.wParam==VK_RIGHT||m.wParam==VK_TAB){selection^=1;draw();}
    continue;
   }
   if(m.message>=WM_MOUSEFIRST&&m.message<=WM_MOUSELAST){
    POINT pt=m.pt;ScreenToClient(panel,&pt);
    int x=pt.x/scale,y=pt.y/scale;
    int hit=(y<h-76||y>=h-32)?-1:(x>=32&&x<272)?0:(x>=288&&x<528)?1:-1;
    if(hit>=0&&selection!=hit){selection=hit;draw();}
    if(m.message==WM_LBUTTONDOWN)pressed=hit;
    if(m.message==WM_LBUTTONUP){if(hit>=0&&pressed==hit){result=hit;break;}pressed=-1;}
    continue;
   }
   DispatchMessageW(&m);
   if(m.message==WM_PAINT&&IsWindow(panel)&&!draw()){result=-1;break;}
   if(GetActiveWindow()!=parent||GetFocus()!=panel)break;
  }
 }
 if(IsWindow(panel))DestroyWindow(panel);
 if(IsWindow(parent)){if(GetActiveWindow()==parent)SetFocus(IsWindow(priorFocus)?priorFocus:parent);InvalidateRect(parent,nullptr,FALSE);}
 return result;
}
bool prompt(int dest,const Losses& loss={},int source=-1){
 int l=language();
 Notice n{l,dest};
 if(dest>=0){
  n.loadLabel=(l==1?L"Загрузить слот ":l==2?L"Завантажити слот ":L"Load slot ")+to_wstring(dest+1);
  wstring slot=l?L"Слот ":L"Slot ";
  auto from=slot+to_wstring(source+1),to=slot+to_wstring(dest+1);
  n.text=l==1?L"Есть в сохранении "+from+L", но нет в игре:":
         l==2?L"Є у збереженні "+from+L", але немає у грі:":
              L"Saved in "+from+L" but missing from the game:";
  auto row=[&](unsigned type,unsigned long long count,LPCWSTR en,LPCWSTR ru,LPCWSTR uk){
   if(!count)return;
   auto& ids=loss.ids[type];
   for(size_t i=0;i<ids.size()&&i<2;++i){
    n.text+=L"\r\n";
    if(!i)n.text+=l==1?ru:l==2?uk:en;
    n.text+=L"  UID "+ids[i];
    if(i==1&&ids.size()>2)n.text+=L" ...";
   }
  };
  row(2,loss.fairies,L"Fairies",L"Феи",L"Феї");
  row(1,loss.spells,L"Spells",L"Заклинания",L"Заклинання");
  row(0,loss.items,L"Items",L"Предметы",L"Предмети");
  row(3,loss.npcs,L"NPCs",L"Персонажи",L"Персонажі");
  n.text+=L"\r\n\r\n";
  n.text+=(l==1?L"Если загрузить ":l==2?L"Якщо завантажити ":L"If you load ")+from;
  n.text+=l==1?L", то:":l==2?L", то:":L":";
  if(loss.items||loss.fairies||loss.spells){
   n.text+=l==1?L"\r\n- Из инвентаря исчезнут указанные ":l==2?L"\r\n- З інвентарю зникнуть зазначені ":L"\r\n- You will lose the listed ";
   auto join=l==1?L" и ":l==2?L" і ":L" and ";
   if(loss.fairies)n.text+=l==1?L"феи":l==2?L"феї":L"fairies";
   if(loss.spells){
    if(loss.fairies)n.text+=loss.items?L", ":join;
    n.text+=l==1?L"заклинания":l==2?L"заклинання":L"spells";
   }
   if(loss.items){
    if(loss.fairies||loss.spells)n.text+=join;
    n.text+=l==1?L"предметы":l==2?L"предмети":L"items";
   }
   n.text+=L".";
  }
  if(loss.npcs)
   n.text+=l==1?L"\r\n- Побеждённые враги могут вернуться.":l==2?L"\r\n- Переможені вороги можуть повернутися.":L"\r\n- Defeated enemies may return.";
  if(loss.items||loss.npcs)n.text+=l==1?L"\r\n- Некоторые задания могут стать недоступны.":l==2?L"\r\n- Деякі завдання можуть стати недоступними.":L"\r\n- Some quests may become unavailable.";
  n.text+=L"\r\n\r\n"+to;
  n.text+=l==1?L": создать и загрузить копию с потерями? ":l==2?L": створити й завантажити копію з втратами? ":L": create and load a copy with losses? ";
  n.text+=from+(l==1?L" без изменений.":l==2?L" без змін.":L" unchanged.");
 }else if(dest==-1)n.text=l==1?L"Для копии нужен свободный слот.":l==2?L"Для копії потрібен вільний слот.":L"A free save slot is required for a copy.";
 else n.text=l==1?L"Проверьте сохранение, карты и заклинания.\nВосстановите нужные моды в Vortex.":l==2?L"Перевірте збереження, карти та заклинання.":L"Check your save, cards and spells.\nRestore the matching mods in Vortex.";
 int decision=kitChoice(GetActiveWindow(),n);if(decision>=0)return decision==1;
 log(6,dest,"Windows recovery prompt");
 struct {DLGTEMPLATE dlg;WORD menu,cls;wchar_t title[32];} t={};
 t.dlg.style=WS_POPUP|WS_CAPTION|WS_SYSMENU|DS_MODALFRAME|DS_CENTER;
 t.dlg.cx=285;t.dlg.cy=dest>=0?165:74;
 wcscpy_s(t.title,l==1?L"Восстановление сохранения":l==2?L"Відновлення збереження":L"ZanZarah — Save recovery");
 return DialogBoxIndirectParamW(GetModuleHandleW(nullptr),&t.dlg,GetActiveWindow(),askProc,(LPARAM)&n)==IDYES;
}
bool vacant(int i){
 for(auto ext:{L"dat",L"zmod",L"zpos"}){
  if(GetFileAttributesW(file(i,ext).c_str())!=INVALID_FILE_ATTRIBUTES||GetLastError()!=ERROR_FILE_NOT_FOUND)return false;
 }
 return true;
}
void createCopy(int src,int dest,const string& original,const string& repaired,const Store& db,const string& prior){
 check(readFile(file(src,L"zmod"),limit,true)==prior);
 auto pos=readFile(file(src,L"zpos"),4096,true);
 string mod;
 if(!db.empty()){
  auto body=encode(db),id=sha(repaired);mod="ZMS1"+id+sha(id+body)+body;
 }
 check(vacant(dest)&&identity(src)==sha(original));
 HANDLE handles[3]={};int used=0;
 auto write=[&](const wchar_t* ext,const string& bytes){
  if(bytes.empty())return;
  HANDLE h=CreateFileW(file(dest,ext).c_str(),GENERIC_WRITE|DELETE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
  check(h!=INVALID_HANDLE_VALUE);handles[used++]=h;
  DWORD n;check(WriteFile(h,bytes.data(),DWORD(bytes.size()),&n,nullptr)&&n==bytes.size()&&FlushFileBuffers(h));
 };
 try{
  write(L"zmod",mod);write(L"zpos",pos);write(L"dat",repaired);
 }catch(...){
  FILE_DISPOSITION_INFO rm={TRUE};
  while(used){auto h=handles[--used];SetFileInformationByHandle(h,FileDispositionInfo,&rm,sizeof(rm));CloseHandle(h);}
  throw;
 }
 while(used)CloseHandle(handles[--used]);
}
// V2: 0 continues, 1 cancels, 2+slot redirects the native load and autosave.
int blocked(int slot){
 if(slot<0||slot>9999)return 0;
 if(busy)return 1;
 struct Guard {Guard(){busy=true;}~Guard(){busy=false;}} guard;
 try{
  if(GetFileAttributesW(file(slot,L"dat").c_str())==INVALID_FILE_ATTRIBUTES&&GetLastError()==ERROR_FILE_NOT_FOUND)return 0;
  size_t offset=0;string data;
  vector<NpcChange> rows;savedModifiers(slot,&offset,&data,&rows);
  Losses loss;
  auto repaired=recoverInventory(data,offset,slot,loss);
  auto prior=readFile(file(slot,L"zmod"),limit,true);
  if(repaired.empty()&&prior.empty()){log(6,slot,"inventory verified");return 0;}
  auto db=decode(prior,sha(data));
  if(repaired.empty())repaired=data;
  auto beforeActors=repaired.size();repairActors(slot,rows,db,repaired,loss);
  if(repaired==data){log(6,slot,"inventory verified");return 0;}
  int dest=0;while(dest<6&&!vacant(dest))++dest;
  if(dest==6){prompt(-1);return 1;}
  if(!prompt(dest,loss,slot)){log(6,slot,"recovery declined");return 1;}
  Losses verified;
  check(recoverInventory(repaired,offset-(beforeActors-repaired.size()),slot,verified).empty());
  createCopy(slot,dest,data,repaired,db,prior);
  log(6,dest,"recovery copy created");return 2+dest;
 }catch(...){log(6,slot,"invalid inventory or failed recovery");prompt(-2);return 1;}
}

// Declarative per-save integer operations. Parse the entire bounded rule file
// before applying it. A bad owner cannot modify another owner's variables.
void runRules(int eventId,int slot){
 try{
  const auto data=readFile(gameRoot()+L"\\Configs\\ZanState.rules",65536,true,true);
  if(data.empty())return;
  check(data.find('\0')==string::npos);
  struct Rule {int event,amount,expected;string name,op,condition;};
  map<string,vector<Rule>> byOwner;
  Modifiers modifiers;bool loaded=false;
  istringstream input(data);
  string line;
  check(getline(input,line)&&(line=="ZANRULES1"||line=="ZANRULES1\r"));
  unsigned count=0;
  while(getline(input,line)){
   istringstream record(line);
   string owner,extra;Rule r;
   check(bool(record>>r.event>>owner>>r.name>>r.op>>r.amount>>r.condition>>r.expected));
   check(!(record>>extra)&&++count<=512&&r.event>=0&&r.event<=3);
   check(owner.size()>7&&owner.rfind("script.",0)==0&&token(owner.c_str())&&token(r.name.c_str()));
   if(!r.event){
    check(r.op=="npc"&&r.condition=="*"&&r.amount>=1&&r.amount<=9999&&r.expected>=0&&r.expected<=65535);
   }else check((r.op=="add"||r.op=="set")&&(r.condition=="*"||token(r.condition.c_str())));
   auto& list=byOwner[owner];check(list.size()<128);list.push_back(r);
  }
  auto& db=stores[0];
  for(const auto& [owner,list]:byOwner)try{
   const auto old=db.find(owner);
   Record r=old==db.end()?Record{1,{}}:old->second;
   check(r.version==1);
   bool changed=false;
   auto value=[&](const string& key){
    auto it=r.values.find(key);
    if(it==r.values.end())return 0;
    int n=0;auto end=it->second.data()+it->second.size();
    auto result=from_chars(it->second.data(),end,n);
    check(result.ec==errc{}&&result.ptr==end);return n;
   };
   for(const auto& action:list){
    if(!action.event){
     if(!loaded&&eventId!=ZAN_NEW){modifiers=savedModifiers(slot);loaded=true;}
     const auto it=modifiers.find({action.amount,action.expected});
     const int stage=it==modifiers.end()?0:it->second;
     check(stage>=0&&stage<=3);
     r.values[action.name]=to_string(stage);changed=true;
     continue;
    }
    if(action.event!=eventId)continue;
    if(action.condition!="*"&&value(action.condition)!=action.expected)continue;
    long long n=action.amount;
    if(action.op=="add")n+=value(action.name);
    check(n>=INT_MIN&&n<=INT_MAX);
    r.values[action.name]=to_string(n);changed=true;
   }
   if(changed){
    auto next=db;next[owner]=std::move(r);
    encode(next);db.swap(next);
   }
  }catch(...){log(eventId,slot,"script owner skipped");}
 }catch(...){log(eventId,slot,"script rules rejected");}
}
void notify(int ev,int slot){
 auto copy=listeners;
 for(auto fn:copy)if(find(listeners.begin(),listeners.end(),fn)!=listeners.end()){
  try{fn(ev,slot);}catch(...){log(ev,slot,"listener failed");}
 }
}
}
ZAPI int __cdecl ZanListen(ZanListener fn,int enable){
 try{
  if(!fn||migrating)return 0;
  auto it=find(listeners.begin(),listeners.end(),fn);
  if(enable&&it==listeners.end())listeners.push_back(fn);
  if(!enable&&it!=listeners.end())listeners.erase(it);
  return 1;
 }catch(...){return 0;}
}
ZAPI int __cdecl ZanSchema(int scope,const char* owner,unsigned version,ZanUpgrade upgrade){
 try{
  if(!version||migrating)return 0;
  auto& db=get(scope,owner);
  accepted[scope].erase(owner);
  if(!db.count(owner)){
   check(db.size()<256);db[owner].version=version;
   try{encode(db);}catch(...){db.erase(owner);throw;}
   accepted[scope][owner]=version;return 1;
  }
  Record& r=db.at(owner);
  if(r.version==version){accepted[scope][owner]=version;return 1;}
  if(r.version>version||!upgrade)return 0;
  auto prior=r;upgradeOwner=owner;upgradeScope=scope;migrating=true;
  try{check(upgrade(scope,owner,r.version,version)!=0);encode(db);r.version=version;}
  catch(...){migrating=false;r=std::move(prior);return 0;}
  migrating=false;accepted[scope][owner]=version;return 1;
 }catch(...){return 0;}
}
ZAPI int __cdecl ZanRead(int scope,const char* owner,const char* key,char* out,unsigned capacity){
 try{
  check(token(key));const auto& value=get(scope,owner).at(owner).values.at(key);
  if(out&&capacity>value.size())memcpy(out,value.c_str(),value.size()+1);
  return (int)value.size()+1;
 }catch(...){return 0;}
}
ZAPI int __cdecl ZanWrite(int scope,const char* owner,const char* key,const char* value){
 try{
  check(token(key));auto& db=get(scope,owner);
  check(migrating||accepted[scope].at(owner)==db.at(owner).version);
  auto& vars=db.at(owner).values;
  if(!value){vars.erase(key);return 1;}
  check(valid(value));
  auto prior=vars;vars[key]=value;
  try{encode(db);}catch(...){vars.swap(prior);throw;}
  return 1;
 }catch(...){return 0;}
}
ZAPI int __cdecl ZanFlushGlobals(){
 try{if(migrating)return 0;if(globalReady)persist(-1,stores[1]);return 1;}catch(...){return 0;}
}
ZAPI void __cdecl ZanStateV1(int eventId,int slot){
 if(busy||migrating||slot<0||slot>9999)return;
 busy=true;
 try{
  if(eventId==ZAN_LOAD||eventId==ZAN_NEW){
   stores[0].clear();accepted[0].clear();active=false;
   if(eventId==ZAN_LOAD)stores[0]=decode(readFile(file(slot,L"zmod"),limit,true),identity(slot));
   active=true;runRules(eventId,slot);notify(eventId,slot);
  }else if(eventId==ZAN_SAVING){
   check(active);notify(eventId,slot);
   auto before=stores[0];runRules(eventId,slot);
   try{
    auto updated=stores[0];
    try{rememberActors(slot,updated);encode(updated);stores[0].swap(updated);}
    catch(...){stores[0].erase(npcOwner);log(eventId,slot,"NPC identity snapshot unavailable");}
    persist(slot,stores[0]);}catch(...){stores[0].swap(before);throw;}
   notify(ZAN_SAVED,slot);
   if(!ZanFlushGlobals())log(eventId,slot,"global flush failed");
  }
  log(eventId,slot,"ok");
 }catch(...){log(eventId,slot,"state unavailable");try{notify(ZAN_FAILED,slot);}catch(...){}}
 busy=false;
}

// Only the pre-load probe has a return value. Preserve the v1 listener ABI.
ZAPI int __cdecl ZanStateV2(int eventId,int slot){
 if(eventId==6)return blocked(slot);
 ZanStateV1(eventId,slot);return 0;
}

// Steam 743506. Sample the decoded instruction at dispatch, before it executes.
// Never follow a stale script pointer outside the synchronous callback.
namespace {
const char* commandName(unsigned op){
 switch(op){
 case 33:return "say";
 case 67:return "setModel";
 case 34:return "choice";
 case 35:return "waitForUser";
 case 36:return "label";
 case 38:return "setCamera";
 case 37:return "exit";
 case 39:return "wizform";
 case 40:return "spell";
 case 56:return "else";
 case 41:return "changeWaypoint";
 case 42:return "fight";
 case 43:return "lookAtPlayer";
 case 44:return "changeDatabase";
 case 45:return "removeNpc";
 case 46:return "catchWizform";
 case 48:return "killPlayer";
 case 53:return "tradingCurrency";
 case 50:return "tradingItem";
 case 51:return "tradingSpell";
 case 52:return "tradingWizform";
 case 49:return "givePlayerCards";
 case 66:return "setupGambling";
 case 54:return "ifPlayerHasCards";
 case 64:return "ifPlayerHasSpecials";
 case 61:return "ifTriggerIsActive";
 case 57:return "removePlayerCards";
 case 58:return "moveSystem";
 case 63:return "movementSpeed";
 case 59:return "modifyWizform";
 case 60:return "lockUserInput";
 case 62:return "modifyTrigger";
 case 65:return "playAnimation";
 case 68:return "ifIsWizform";
 case 69:return "startPrelude";
 case 70:return "npcWizFormEscapes";
 case 71:return "dance";
 case 72:return "setGlobal";
 case 73:return "beginIf_global";
 case 74:return "talk";
 case 75:return "goto";
 case 76:return "gotoRandomLabel";
 case 77:return "ask";
 case 78:return "chafferWizForms";
 case 79:return "setNpcType";
 case 80:return "deployNpcAtTrigger";
 case 81:return "delay";
 case 82:return "gotoLabelByRandom";
 case 83:return "ifCloseToWaypoint";
 case 84:return "removeWizForms";
 case 85:return "ifNpcModifierHasValue";
 case 86:return "setNpcModifier";
 case 87:return "defaultWizForm";
 case 88:return "idle";
 case 89:return "ifPlayerIsClose";
 case 90:return "ifNumberOfNpcsIs";
 case 91:return "startEffect";
 case 92:return "setTalkLabels";
 case 93:return "setCollision";
 case 94:return "tradeWizform";
 case 95:return "createDynamicItems";
 case 96:return "playVideo";
 case 97:return "removeNpcAtTrigger";
 case 98:return "revive";
 case 99:return "lookAtTrigger";
 case 100:return "ifTriggerIsEnabled";
 case 101:return "playSound";
 case 102:return "playInArena";
 case 103:return "startActorEffect";
 case 104:return "endActorEffect";
 case 105:return "createSceneObjects";
 case 106:return "evolveWizForm";
 case 107:return "removeBehaviour";
 case 108:return "unlockDoor";
 case 109:return "endGame";
 case 110:return "defaultDeck";
 case 111:return "subGame";
 case 112:return "modifyEffect";
 case 113:return "playPlayerAnimation";
 case 115:return "playAmyVoice";
 case 114:return "createDynamicModel";
 case 116:return "deploySound";
 case 117:return "givePlayerPresent";
 case 55:return "endIf";
 default:return nullptr;
 }
}
bool commandText(int kind,const unsigned* vm,char* out){
 __try{
  if(kind==1){
   if(vm[0xb0c/4]!=0)return false;
   int worldIndex=((const int*)vm[3])[0x40/4];
   sprintf_s(out,512,"retreat trigger=%d",worldIndex);
   return true;
  }
  const char* name=commandName(vm[2]);
  if(!name)return false;
  unsigned pos=vm[1],size=vm[9];
  const char* code=(const char*)vm[8];
  if(!code||pos>size||size>262144)return false;
  unsigned line=1,hash=2166136261u;
  for(unsigned i=0;i<size;++i){
   unsigned char c=code[i];
   if(c==0)break;
   if(c=='\r')continue;
   if(i<pos&&c=='\n')++line;
   hash=(hash^c)*16777619u;
  }
  while(pos&&strchr("\r\n \t",code[pos-1])){
   if(code[--pos]=='\n')--line;
  }
  int n=sprintf_s(out,512,"%08X %u %s",hash,line,name);
  unsigned start=vm[4],end=vm[5];
  if(end<start||end-start>16*32||(end-start)%16)return false;
  for(unsigned i=start;i<end&&n<420;i+=16){
    auto arg=(const unsigned*)i;
    const char* text=(const char*)arg[1];
    unsigned len=arg[2];
    out[n++]='.';
    if(!text||len>64){out[n++]='?';continue;}
    for(unsigned j=0;j<len;j++){
      unsigned char c=text[j];
      out[n++]=(c>32&&c<127)?char(c):'?';
    }
  }
  out[n]=0;
  return true;
 }__except(EXCEPTION_EXECUTE_HANDLER){return false;}
}
HANDLE traceHandle=INVALID_HANDLE_VALUE;
unsigned traceSize=0;
bool openCommandLog(){
 wchar_t path[MAX_PATH];
 DWORD n=GetModuleFileNameW(nullptr,path,MAX_PATH);
 if(!n||n>=MAX_PATH)return false;
 auto slash=wcsrchr(path,L'\\');
 if(!slash||slash-path>MAX_PATH-30)return false;
 wcscpy_s(slash+1,MAX_PATH-(slash+1-path),L"ZanCommands.log");
 if(traceHandle!=INVALID_HANDLE_VALUE){
   CloseHandle(traceHandle);
   traceHandle=INVALID_HANDLE_VALUE;
   wchar_t older[MAX_PATH];swprintf_s(older,L"%s.1",path);
   MoveFileExW(path,older,MOVEFILE_REPLACE_EXISTING);
 }
 if(GetFileAttributesW(path)!=INVALID_FILE_ATTRIBUTES&&(GetFileAttributesW(path)&FILE_ATTRIBUTE_REPARSE_POINT))return false;
 traceHandle=CreateFileW(path,GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_DELETE,nullptr,CREATE_ALWAYS,FILE_ATTRIBUTE_NORMAL,nullptr);
 traceSize=0;
 return traceHandle!=INVALID_HANDLE_VALUE;
}
}
ZAPI void __cdecl ZanTraceV1(int kind,const unsigned* vm){
 static volatile LONG writing;
 if(InterlockedCompareExchange(&writing,1,0))return;
 DWORD last=GetLastError();
 char cmd[512]={};
 if(commandText(kind,vm,cmd)&&((traceHandle!=INVALID_HANDLE_VALUE&&traceSize<8*1024*1024)||openCommandLog())){
  SYSTEMTIME now;GetSystemTime(&now);
  char line[640];DWORD sent=0;
  int n=sprintf_s(line,"%04u-%02u-%02uT%02u:%02u:%02u.%03uZ %lu %s\r\n",now.wYear,now.wMonth,now.wDay,now.wHour,now.wMinute,now.wSecond,now.wMilliseconds,GetCurrentProcessId(),cmd);
  if(n>0&&WriteFile(traceHandle,line,n,&sent,nullptr))traceSize+=sent;
 }
 SetLastError(last);
 InterlockedExchange(&writing,0);
}
