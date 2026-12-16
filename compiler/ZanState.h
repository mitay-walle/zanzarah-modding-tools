#pragma once
#ifdef ZANSTATE_BUILD
#define ZAPI extern "C" __declspec(dllexport)
#else
#define ZAPI extern "C" __declspec(dllimport)
#endif
enum ZanScope { ZAN_SLOT=0, ZAN_GLOBAL=1 };
enum ZanEvent { ZAN_NEW=1, ZAN_LOAD=2, ZAN_SAVING=3, ZAN_SAVED=4, ZAN_FAILED=5 };
typedef void (__cdecl *ZanListener)(int eventId,int slot);
typedef int (__cdecl *ZanUpgrade)(int scope,const char* owner,unsigned previous,unsigned next);
ZAPI int __cdecl ZanListen(ZanListener callback,int enable);
ZAPI int __cdecl ZanSchema(int scope,const char* owner,unsigned version,ZanUpgrade upgrade);
ZAPI int __cdecl ZanRead(int scope,const char* owner,const char* key,char* out,unsigned capacity);
ZAPI int __cdecl ZanWrite(int scope,const char* owner,const char* key,const char* value);
ZAPI int __cdecl ZanFlushGlobals();

