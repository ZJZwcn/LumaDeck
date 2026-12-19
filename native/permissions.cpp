#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlobj_core.h>
#include <shldisp.h>
#include <shlguid.h>
#include <exdisp.h>
#include <shobjidl.h>
#include <servprov.h>
#include <wrl/client.h>
using Microsoft::WRL::ComPtr;

// Launch only this binary, with fixed arguments. Explorer handles returning to
// the desktop user's normal privilege level. Never persist an elevation rule.
extern "C" int elevated() { return IsUserAnAdmin() ? 1 : 0; }
static HRESULT normal_launch(const wchar_t* path) {
    ComPtr<IShellWindows> windows;
    HRESULT hr=CoCreateInstance(CLSID_ShellWindows,nullptr,CLSCTX_LOCAL_SERVER,IID_PPV_ARGS(&windows));
    if(FAILED(hr))return hr;
    VARIANT desktop{},unused{};desktop.vt=VT_I4;desktop.lVal=CSIDL_DESKTOP;
    long hwnd=0;
    ComPtr<IDispatch> disp;
    hr=windows->FindWindowSW(&desktop,&unused,SWC_DESKTOP,&hwnd,SWFO_NEEDDISPATCH,&disp);
    if(FAILED(hr)||!disp)return E_FAIL;
    ComPtr<IServiceProvider> provider;
    ComPtr<IShellBrowser> browser;
    ComPtr<IShellView> view;
    ComPtr<IDispatch> background,app;
    ComPtr<IShellFolderViewDual> folder;
    ComPtr<IShellDispatch2> shell;
    if(FAILED(disp.As(&provider)) ||
       FAILED(provider->QueryService(SID_STopLevelBrowser,IID_PPV_ARGS(&browser))) ||
       FAILED(browser->QueryActiveShellView(&view)) ||
       FAILED(view->GetItemObject(SVGIO_BACKGROUND,IID_PPV_ARGS(&background))) ||
       FAILED(background.As(&folder)) || FAILED(folder->get_Application(&app)) ||
       !app || FAILED(app.As(&shell)))return E_FAIL;
    BSTR file=SysAllocString(path);
    VARIANT args{};args.vt=VT_BSTR;args.bstrVal=SysAllocString(L"--switch-normal");
    hr=file&&args.bstrVal?shell->ShellExecute(file,args,unused,unused,unused):E_OUTOFMEMORY;
    SysFreeString(file); VariantClear(&args);return hr;
}
extern "C" DWORD switch_user_mode(HWND owner,int admin) {
    wchar_t path[32768]{};
    DWORD n=GetModuleFileNameW(nullptr,path,ARRAYSIZE(path));
    if(!n || n>=ARRAYSIZE(path) || admin==elevated())return ERROR_INVALID_PARAMETER;
    if(!admin)return SUCCEEDED(normal_launch(path))?0:ERROR_NOT_READY;
    SHELLEXECUTEINFOW info{sizeof(info)};
    info.fMask=SEE_MASK_NOASYNC|SEE_MASK_FLAG_NO_UI;
    info.hwnd=owner;info.lpVerb=L"runas";info.lpFile=path;
    info.lpParameters=L"--switch-admin";info.nShow=SW_SHOWNORMAL;
    if(ShellExecuteExW(&info))return 0;
    DWORD err=GetLastError();return err?err:ERROR_ACCESS_DENIED;
}
