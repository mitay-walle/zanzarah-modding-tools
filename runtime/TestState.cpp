#include "ZanState.h"
#include <cassert>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <string>
extern "C" __declspec(dllimport) void __cdecl ZanStateV1(int,int);
extern "C" __declspec(dllimport) void __cdecl ZanTraceV1(int,const unsigned*);
extern "C" __declspec(dllimport) int __cdecl ZanStateV2(int,int);
#define NOMINMAX
#include <windows.h>
#pragma comment(lib,"user32.lib")
static int answer;
static bool seen;
static LRESULT CALLBACK observe(int code,WPARAM wp,LPARAM lp){
 if(code>=0){
  auto& msg=*(CWPRETSTRUCT*)lp;
  if(msg.message==WM_INITDIALOG){
   wchar_t text[1024]={};GetDlgItemTextW(msg.hwnd,101,text,1024);
   char utf[4096]={};WideCharToMultiByte(CP_UTF8,0,text,-1,utf,sizeof(utf),nullptr,nullptr);puts(utf);
   seen=true;assert(GetFocus()==GetDlgItem(msg.hwnd,IDNO));
   assert(LOWORD(SendMessageW(msg.hwnd,DM_GETDEFID,0,0))==IDNO);
   assert((GetDlgItem(msg.hwnd,IDYES)!=nullptr)==(answer!=0));
   PostMessageW(msg.hwnd,WM_COMMAND,answer?answer:IDNO,0);
  }
 }
 return CallNextHookEx(nullptr,code,wp,lp);
}
static int events[6];
void listen(int id,int){events[id]++;}
int change(int scope,const char* owner,unsigned from,unsigned to){
 assert(from==1&&to==2);
 return ZanWrite(scope,owner,"quest","next");
}
int fail(int scope,const char* owner,unsigned from,unsigned to){change(scope,owner,from,to);return 0;}
std::string value(const char* owner,int scope=0){
 char s[80]={};assert(ZanRead(scope,owner,"quest",s,sizeof(s)));return s;
}
int main(int argc,char** argv){
 if(argc==3&&!strcmp(argv[1],"--snapshot")){
  int slot=atoi(argv[2]);ZanStateV1(ZAN_LOAD,slot);ZanStateV1(ZAN_SAVING,slot);return 0;
 }
 if(argc==4&&!strcmp(argv[1],"--choice")){
  auto desktop=CreateDesktopW((L"ZanTest"+std::to_wstring(GetCurrentProcessId())).c_str(),nullptr,nullptr,0,GENERIC_ALL,nullptr);
  assert(desktop&&SetThreadDesktop(desktop));
  answer=atoi(argv[2]);
  auto h=SetWindowsHookExW(WH_CALLWNDPROCRET,observe,nullptr,GetCurrentThreadId());assert(h);
  int result=ZanStateV2(6,atoi(argv[3]));
  UnhookWindowsHookEx(h);
  printf("dialog=%d result=%d\n",int(seen),result);return result;
 }
 if(argc==2&&!strcmp(argv[1],"--guard"))return ZanStateV2(6,0);
 if(argc==2&&!strcmp(argv[1],"--commands")){
  unsigned vm[10]={};
  const char code[]="&.1006\r\n*.23.0\r\n";
  unsigned args[]={0,(unsigned)"23",2,0,0,(unsigned)"0",1,0};
  vm[1]=sizeof(code)-1;vm[2]='*';vm[4]=(unsigned)args;vm[5]=(unsigned)(args+8);
  vm[8]=(unsigned)code;vm[9]=sizeof(code)-1;
  ZanTraceV1(0,vm);ZanTraceV1(0,nullptr);
  unsigned actor[17]={},state[0xb10/4]={};actor[16]=0xffffffff;state[3]=(unsigned)actor;
  ZanTraceV1(1,state);
  puts("Trace dispatched");return 0;
 }

 if(argc==3&&!strcmp(argv[1],"--inspect-copy")){
  ZanStateV1(ZAN_LOAD,0);
  assert(value("script.test")==argv[2]);
  puts("Read native modifier from disposable copy");
  return 0;
 }
 if(argc==2&&!strcmp(argv[1],"--linked-copy")){
  ZanStateV1(ZAN_LOAD,0);
  char v[16]={};
  const auto stage=[&](const char* key){
   assert(ZanRead(0,"script.tiralin-trial",key,v,sizeof(v)));
   return std::string(v);
  };
  assert(stage("tiralin")=="3");
  ZanStateV1(ZAN_SAVING,0);
  assert(stage("claimed")=="1");
  ZanStateV1(ZAN_NEW,1);assert(stage("tiralin")=="0");
  ZanStateV1(ZAN_LOAD,0);assert(stage("tiralin")=="3"&&stage("claimed")=="1");
  puts("Linked quest stage, conditional saving, slot isolation and reload passed");
  return 0;
 }
 if(argc!=2||strcmp(argv[1],"--disposable"))return 2;
 // Test a real save/load pair and isolation using compiled JSON rules.
 if(std::ifstream("../Configs/ZanState.rules").good()){
  ZanStateV1(ZAN_NEW,0);
  assert(value("script.trial")=="1");
  ZanStateV1(ZAN_SAVING,0);
  assert(value("script.trial")=="2");
  ZanStateV1(ZAN_NEW,1);
  assert(value("script.trial")=="1");
  ZanStateV1(ZAN_LOAD,0);
  assert(value("script.trial")=="3");
  assert(value("script.second")=="7");
  assert(!ZanRead(0,"script.overflow","quest",nullptr,0));
  ZanStateV1(ZAN_SAVING,0);
  ZanStateV1(ZAN_LOAD,0);
  assert(value("script.trial")=="4");
  puts("compiled JSON rules: new, save, reload, conditions, overflow and owner isolation passed");
  return 0;
 }
 assert(ZanListen(listen,1));
 if(std::ifstream("../Save/ZanGlobals.zmod").good()){
  assert(ZanSchema(1,"a",1,nullptr));assert(value("a",1)=="global");puts("global restart passed");return 0;
 }
 assert(!ZanSchema(0,"a",1,nullptr));
 assert(ZanSchema(1,"a",1,nullptr));assert(ZanWrite(1,"a","quest","global"));
 ZanStateV1(ZAN_NEW,0);
 assert(ZanSchema(0,"a",1,nullptr)&&ZanSchema(0,"b",1,nullptr));
 assert(!ZanWrite(0,"../a","quest","x"));
 assert(ZanWrite(0,"a","quest","Эмми")&&ZanWrite(0,"b","quest","retained"));
 assert(!ZanWrite(0,"a","quest",std::string(16385,'v').c_str()));
 ZanStateV1(ZAN_SAVING,0);
 ZanStateV1(ZAN_NEW,1);
 assert(!ZanRead(0,"a","quest",nullptr,0));
 assert(value("a",1)=="global");
 ZanStateV1(ZAN_LOAD,0);assert(value("a")=="Эмми");
 assert(!ZanSchema(0,"a",2,fail));assert(value("a")=="Эмми");
 assert(ZanSchema(0,"a",2,change));assert(value("a")=="next");
 assert(!ZanSchema(0,"a",1,nullptr));
 assert(!ZanWrite(0,"a","quest","downgrade"));
 ZanStateV1(ZAN_SAVING,1);ZanStateV1(ZAN_LOAD,1);
 assert(value("a")=="next"&&value("b")=="retained");
 ZanStateV1(ZAN_LOAD,0);assert(value("a")=="Эмми");
 assert(events[1]==2&&events[2]==3&&events[3]==2&&events[4]==2&&!events[5]);
 std::ifstream src("../Save/_0000.zmod",std::ios::binary);
 std::ofstream("../Save/_0001.zmod",std::ios::binary)<<src.rdbuf();
 ZanStateV1(ZAN_LOAD,1);assert(!ZanRead(0,"a","quest",nullptr,0));
 std::ofstream("../Save/_0001.zmod",std::ios::binary)<<"bad";
 ZanStateV1(ZAN_LOAD,1);assert(!ZanRead(0,"a","quest",nullptr,0));
 ZanStateV1(ZAN_SAVING,1);assert(events[5]==2);
 puts("state, migration rollback, preservation, mismatch and corruption passed");
}
