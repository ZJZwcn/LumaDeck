#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <powrprof.h>
#include <pdh.h>
#include <pdhmsg.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <shellapi.h>
#include <shlobj.h>
#include <commctrl.h>
#include <tlhelp32.h>
#include <algorithm>
#include <map>
#include <cmath>
#include <cstring>
#include "AlienRGB_SDK.h"
using namespace AlienRGB_SDK;
// Only called on the device worker. Never load or modify the old GUI's registry settings.
struct Board {
    AlienFan_SDK::Control fw;
    Mappings usb;
    PDH_HQUERY query = nullptr;
    PDH_HCOUNTER extra[5]{};
    PDH_HCOUNTER disk = nullptr, gpu = nullptr;
    IAudioMeterInformation* meter = nullptr;
    bool supported=false;
    Board(bool disks) {
        if (IsUserAnAdmin()) supported=fw.Probe(disks);
        usb.AlienFXEnumDevices(supported ? &fw : nullptr);
        if(!PdhOpenQueryW(nullptr,0,&query)) {
            PdhAddEnglishCounterW(query,L"\\PhysicalDisk(_Total)\\% Idle Time",0,&disk);
            PdhAddEnglishCounterW(query,L"\\GPU Engine(*)\\Utilization Percentage",0,&gpu);
            const wchar_t* paths[]={L"\\Thermal Zone Information(*)\\Temperature",L"\\BatteryStatus(*)\\ChargeRate",L"\\BatteryStatus(*)\\DischargeRate",L"\\EsifDeviceInformation(*)\\Temperature",L"\\EsifDeviceInformation(*)\\RAPL Power"};
            for(int j=0;j<(IsUserAnAdmin()?5:3);++j)PdhAddEnglishCounterW(query,paths[j],0,&extra[j]);
            PdhCollectQueryData(query);
        }
    }
    ~Board(){ if(query) PdhCloseQuery(query); if(meter) meter->Release(); }
};
static Board* b=nullptr;
extern "C" {
void init_board(int disks) {delete b; b=new Board(disks);}
void close_board(){delete b;b=nullptr;}
// Every operation has a typed wrapper in Rust. No raw WMI or HID commands exposed to the UI.
int read_board(int op,int i,char* name){
    auto& f=b->fw;
    if(op==0)return b->supported;
    if(op==1)return (int)b->usb.fxdevs.size();
    if(op==2 && unsigned(i)<b->usb.fxdevs.size()){
        auto& d=b->usb.fxdevs[i]; strncpy_s(name,256,d.name.c_str(),_TRUNCATE);return d.devID;
    }
    if(op==3 && unsigned(i)<b->usb.fxdevs.size())return b->usb.fxdevs[i].dev->version;
    if(op==4)return IsUserAnAdmin();
    if(op==22 && unsigned(i)<b->usb.fxdevs.size()) {
        auto* dev=b->usb.fxdevs[i].dev;
        return dev ? dev->QueryElcPlatform() : -1;
    }
    if(!b->supported)return -1;
    switch(op){
        case 5:return (int)f.powers.size();
        case 6:return unsigned(i)<f.powers.size()?f.powers[i]:-1;
        case 7:return f.GetPower(true);
        case 8:return f.isGmode;
        case 9:return (int)f.fans.size();
        case 10:return f.GetFanRPM(i);
        case 11:return f.GetMaxRPM(i);
        case 12:return f.GetFanBoost(i);
        case 13:return (int)f.sensors.size();
        case 14:if(unsigned(i)<f.sensors.size()) {auto& s=f.sensors[i];strncpy_s(name,256,s.name.c_str(),_TRUNCATE);return s.sid;}break;
        case 15:return f.GetTempValue(i);
        case 16:return f.isTcc?f.maxTCC:-1;
        case 17:return f.isTcc?f.maxOffset:-1;
        case 18:return f.GetTCC();
        case 19:return f.GetXMP();
        case 20:return f.m_Refresher && SUCCEEDED(f.m_Refresher->Refresh(0));
        case 21:return f.GetFanPercent(i);
    }return -1;
}
int write_board(int op,int i,int val) {
    auto& f=b->fw;if(!b->supported || !IsUserAnAdmin())return -1;
    if(op==0 && find(f.powers.begin(),f.powers.end(),val)!=f.powers.end())return f.SetPower(val);
    if(op==1 && f.isGmode && (val==1 || val==0))return f.SetGMode(val);
    if(op==2 && unsigned(i)<f.fans.size() && val>=0 && val<=150 && f.GetPower(true)==0)return f.SetFanBoost(i,val);
    if(op==3 && f.isTcc && val>=f.maxTCC-f.maxOffset && val<=f.maxTCC)return f.SetTCC(val);
    if(op==4 && f.isXMP && val>=0 && val<=2)return f.SetXMP(val);
    return -1;
}
int paint_whole(unsigned char r, unsigned char g, unsigned char blue, int brightness) {
    auto* d=b->usb.GetDeviceById((DWORD)0x187c0551);
    return d && d->dev && d->dev->SetWholeBacklight(r,g,blue,brightness);
}
int paint(unsigned id,const unsigned char* data,int count,int brightness,int fx,int tempo){
    auto d=b->usb.GetDeviceById((DWORD)id);if(!d || !d->dev || count<1 || count>256)return -1;
    vector<Afx_lightblock> blocks; vector<Afx_light> keys;
    for(int j=0;j<count;j++){
        auto v=data+4*j;
        keys.push_back({v[0],{},""});blocks.push_back({v[0],{{0,0,0,v[1],v[2],v[3]}}});
    }
    if(brightness>=0)d->dev->SetBrightness((BYTE)brightness,255,&keys,false);
    if(fx>=0){
        if(!d->dev->IsHaveGlobal())return -1;
        auto v=data+4*(count-1);
        return d->dev->SetGlobalEffects(fx,1,2,tempo,{data[3],data[2],data[1]},{v[3],v[2],v[1]})?1:-1;
    }
    bool sent=d->dev->SetMultiAction(&blocks,false);
    bool done=d->dev->UpdateColors();return sent && done?1:0;
}
void perf(double* disk,double* gpu){
    if(!b->query||PdhCollectQueryData(b->query))return;
    PDH_FMT_COUNTERVALUE v{};
    if(b->disk && !PdhGetFormattedCounterValue(b->disk,PDH_FMT_DOUBLE,nullptr,&v)&& v.CStatus<=1)*disk=100-v.doubleValue;
    DWORD size=0,n=0;
    if(b->gpu && PdhGetFormattedCounterArrayW(b->gpu,PDH_FMT_DOUBLE,&size,&n,nullptr)==PDH_MORE_DATA && size<32000000){
        vector<BYTE> buff(size);auto items=(PDH_FMT_COUNTERVALUE_ITEM_W*)buff.data();
        if(!PdhGetFormattedCounterArrayW(b->gpu,PDH_FMT_DOUBLE,&size,&n,items)){
            map<wstring,double> engines;
            for(unsigned i=0;i<n;i++)if(items[i].FmtValue.CStatus<=1){auto k=wcsstr(items[i].szName,L"luid_");if(k)*gpu=max(*gpu,engines[k]+=items[i].FmtValue.doubleValue);}
        }
    }
}
int perf_extra(int kind,double* values){
    if(unsigned(kind)>=5||!b->extra[kind])return 0;
    DWORD size=0,count=0;auto ctr=b->extra[kind];
    if(PdhGetFormattedCounterArrayW(ctr,PDH_FMT_DOUBLE,&size,&count,nullptr)!=PDH_MORE_DATA || size>4000000)return 0;
    vector<BYTE> buf(size);auto items=(PDH_FMT_COUNTERVALUE_ITEM_W*)buf.data();
    if(PdhGetFormattedCounterArrayW(ctr,PDH_FMT_DOUBLE,&size,&count,items))return 0;
    for(unsigned i=0;i<count&&i<64;++i)if(items[i].FmtValue.CStatus<=1)values[i]=items[i].FmtValue.doubleValue;
    return (int)min(count,64UL);
}
int audio_peak(){
    if(!b->meter){
        IMMDeviceEnumerator* en=nullptr;IMMDevice* dev=nullptr;
        if(SUCCEEDED(CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_ALL,IID_PPV_ARGS(&en)))){
            if(SUCCEEDED(en->GetDefaultAudioEndpoint(eRender,eMultimedia,&dev))){
                dev->Activate(__uuidof(IAudioMeterInformation),CLSCTX_ALL,nullptr,(void**)&b->meter);dev->Release();
            }en->Release();
        }
    }
    float peak=0;if(!b->meter)return -1;
    if(FAILED(b->meter->GetPeakValue(&peak))){b->meter->Release();b->meter=nullptr;return -1;}return int(peak*1000);
}
int sample_rgb(int x,int y){auto dc=GetDC(nullptr);if(!dc)return -1;
    auto c=GetPixel(dc,MulDiv(GetSystemMetrics(SM_CXSCREEN)-1,x,100),MulDiv(GetSystemMetrics(SM_CYSCREEN)-1,y,100));ReleaseDC(nullptr,dc);return c;}
int boost(int write,int ac,int dc){
    GUID* plan=nullptr;if(PowerGetActiveScheme(nullptr,&plan))return -1;
    const GUID boostMode={0xbe337238,0x0d82,0x4146,{0xa9,0x60,0x4f,0x37,0x49,0xd4,0x70,0xc7}};
    DWORD a=0,d=0;int result=-1;
    if(!PowerReadACValueIndex(nullptr,plan,&GUID_PROCESSOR_SETTINGS_SUBGROUP,&boostMode,&a) && !PowerReadDCValueIndex(nullptr,plan,&GUID_PROCESSOR_SETTINGS_SUBGROUP,&boostMode,&d)){
        result=(int)(a*10+d);
        if(write){
            if(unsigned(ac)>6 || unsigned(dc)>6)result=-1;
            else if(PowerWriteACValueIndex(nullptr,plan,&GUID_PROCESSOR_SETTINGS_SUBGROUP,&boostMode,ac)||PowerWriteDCValueIndex(nullptr,plan,&GUID_PROCESSOR_SETTINGS_SUBGROUP,&boostMode,dc)||PowerSetActiveScheme(nullptr,plan)){
                PowerWriteACValueIndex(nullptr,plan,&GUID_PROCESSOR_SETTINGS_SUBGROUP,&boostMode,a);
                PowerWriteDCValueIndex(nullptr,plan,&GUID_PROCESSOR_SETTINGS_SUBGROUP,&boostMode,d);PowerSetActiveScheme(nullptr,plan);result=-1;
            }
        }
    }
    LocalFree(plan);return result;
}
}
// Win32 integration; no writes or global hooks until the user opts in.
static UINT taskbar=0;static HWND panel=nullptr;static int command=0;
static map<int,NOTIFYICONDATAW> icons;
static LRESULT CALLBACK callback(HWND h,UINT msg,WPARAM w,LPARAM l,UINT_PTR,DWORD_PTR){
    if(msg==WM_APP+79){
        if(l==WM_LBUTTONUP)command=1000+(int)w;
        if(l==WM_RBUTTONUP){
            POINT pt;GetCursorPos(&pt);auto menu=CreatePopupMenu();
            AppendMenuW(menu,MF_STRING,1000+w,L"打开澄控");AppendMenuW(menu,MF_STRING,10,L"暂停 / 继续采样");
            AppendMenuW(menu,MF_STRING,2000+w,L"重置极值");AppendMenuW(menu,MF_STRING,12,L"停止控制并恢复风扇");
            AppendMenuW(menu,MF_SEPARATOR,0,nullptr);AppendMenuW(menu,MF_STRING,13,L"退出");
            SetForegroundWindow(h);command=TrackPopupMenu(menu,TPM_RETURNCMD|TPM_RIGHTBUTTON,pt.x,pt.y,0,h,nullptr);DestroyMenu(menu);
        }return 0;
    }
    if(msg==WM_HOTKEY && w>=100 && w<=127){
        if(w==126 && (HIWORD(l)!=VK_F17 || LOWORD(l)!=0))return 0;
        if(command!=12 && command!=13) command=(int)w;
        return 0;
    }
    if(msg==WM_POWERBROADCAST && w==PBT_APMSUSPEND)command=12;
    if(msg==taskbar && taskbar)for(auto& kv:icons)Shell_NotifyIconW(NIM_ADD,&kv.second);
    return DefSubclassProc(h,msg,w,l);
}
static HICON digit(int val,DWORD col,bool invert){
    HDC dc=GetDC(nullptr),mem=CreateCompatibleDC(dc);HBITMAP bmp=CreateCompatibleBitmap(dc,64,64);HGDIOBJ old=SelectObject(mem,bmp);
    COLORREF fg=invert?col:RGB(8,20,30),bg=invert?RGB(8,20,30):col;SetBkColor(mem,bg);SetTextColor(mem,fg);
    auto brush=CreateSolidBrush(bg);RECT r{0,0,64,64};FillRect(mem,&r,brush);DeleteObject(brush);
    wstring text=to_wstring(val);auto font=CreateFontW(text.size()<3?-52:text.size()==3?-35:-26,0,0,0,FW_BOLD,0,0,0,0,0,0,ANTIALIASED_QUALITY,0,L"Segoe UI");
    auto orig=SelectObject(mem,font);DrawTextW(mem,text.c_str(),-1,&r,DT_SINGLELINE|DT_CENTER|DT_VCENTER);SelectObject(mem,orig);DeleteObject(font);SelectObject(mem,old);
    BYTE empty[512]{};auto mask=CreateBitmap(64,64,1,1,empty);ICONINFO ii{TRUE,0,0,mask,bmp};auto icon=CreateIconIndirect(&ii);DeleteObject(bmp);DeleteObject(mask);DeleteDC(mem);ReleaseDC(nullptr,dc);return icon;
}
extern "C" {
void tray_start(HWND h){panel=h;taskbar=RegisterWindowMessageW(L"TaskbarCreated");SetWindowSubclass(h,callback,79,0);}
int tray_next(){int r=command;command=0;return r;}
void tray_icon(int id,int value,int color,int inv,const wchar_t* tip){
    auto found=icons.find(id);bool add=found==icons.end();
    if(!add){if(!tip)Shell_NotifyIconW(NIM_DELETE,&found->second);if(id)DestroyIcon(found->second.hIcon);icons.erase(found);}
    if(!tip)return;
    auto& n=icons[id];n.cbSize=sizeof(n);n.hWnd=panel;n.uID=id;n.uFlags=NIF_ICON|NIF_MESSAGE|NIF_TIP;n.uCallbackMessage=WM_APP+79;
    n.hIcon=id?digit(value,color,inv):LoadIconW(GetModuleHandleW(nullptr),MAKEINTRESOURCEW(1));if(!n.hIcon)n.hIcon=LoadIconW(nullptr,MAKEINTRESOURCEW(32512));
    wcsncpy_s(n.szTip,tip,_TRUNCATE);Shell_NotifyIconW(add?NIM_ADD:NIM_MODIFY,&n);
}
void tray_finish(){while(!icons.empty())tray_icon(icons.begin()->first,0,0,0,nullptr);RemoveWindowSubclass(panel,callback,79);}
// Dell's Fn + F9 is delivered as F17. Never intercept a regular F9 press.
int game_key(int enable){
    UnregisterHotKey(panel,126);
    return !enable || RegisterHotKey(panel,126,MOD_NOREPEAT,VK_F17);
}
// Used only by --widget-test: the test process has no hardware worker.
int game_route_test(){
    if(!panel)return 0;
    command=0;
    SendMessageW(panel,WM_HOTKEY,126,MAKELPARAM(0,VK_F9));
    const bool ignored=tray_next()==0;
    SendMessageW(panel,WM_HOTKEY,126,MAKELPARAM(0,VK_F17));
    return tray_next()==126 && ignored;
}
void game_notice(const wchar_t* text,int failed){
    auto icon=icons.find(0);if(icon==icons.end())return;
    auto data=icon->second;
    data.uFlags=NIF_INFO|NIF_REALTIME;
    data.dwInfoFlags=(failed?NIIF_WARNING:NIIF_INFO)|NIIF_NOSOUND;
    wcscpy_s(data.szInfoTitle,L"澄控 · Dell G 模式");
    wcsncpy_s(data.szInfo,text,_TRUNCATE);
    Shell_NotifyIconW(NIM_MODIFY,&data);
}
int keys(int enable){int missed=0;for(int i=0;i<28;i++){
    if(i==26)continue;
    UnregisterHotKey(panel,100+i);if(!enable)continue;
    UINT key=i<20?'0'+i%10:i<24?VK_F9+i-20:i==24?VK_OEM_PLUS:i==25?VK_OEM_MINUS:VK_F18;
    UINT mod=i>=26?0:MOD_CONTROL|(i>=10&&i<20?MOD_ALT:MOD_SHIFT);
    if(!RegisterHotKey(panel,100+i,mod|MOD_NOREPEAT,key))missed++;
}return missed;}
int idle_seconds(){LASTINPUTINFO li{sizeof(li)};return GetLastInputInfo(&li)?(GetTickCount()-li.dwTime)/1000:0;}
int autostart(int op){
    HKEY k;if(RegOpenKeyExW(HKEY_CURRENT_USER,L"Software\\Microsoft\\Windows\\CurrentVersion\\Run",0,op<0?KEY_READ:KEY_SET_VALUE,&k))return -1;
    LONG r=0;if(op<0)r=RegQueryValueExW(k,L"LumaDeck",nullptr,nullptr,nullptr,nullptr);
    else if(op==0)r=RegDeleteValueW(k,L"LumaDeck");else{wchar_t path[32768]{};GetModuleFileNameW(NULL,path,32768);wstring line=L"\""+wstring(path)+L"\" --startup";r=RegSetValueExW(k,L"LumaDeck",0,REG_SZ,(BYTE*)line.c_str(),(DWORD)(line.size()+1)*2);}
    RegCloseKey(k);return op<0?r==0:(r==0||(!op&&r==ERROR_FILE_NOT_FOUND))?1:-1;
}
void system_info(double* a){
    static ULARGE_INTEGER oi{},ok{},ou{};ULARGE_INTEGER i{},k{},u{};
    if(GetSystemTimes((LPFILETIME)&i,(LPFILETIME)&k,(LPFILETIME)&u)){
        auto delta=k.QuadPart-ok.QuadPart+u.QuadPart-ou.QuadPart;
        if(ok.QuadPart&&delta)a[0]=100.-100.*(i.QuadPart-oi.QuadPart)/delta;oi=i;ok=k;ou=u;
    }
    MEMORYSTATUSEX m{sizeof(m)};if(GlobalMemoryStatusEx(&m)){a[1]=m.dwMemoryLoad;a[2]=m.ullTotalPhys/1073741824.;}
    SYSTEM_POWER_STATUS s{};if(GetSystemPowerStatus(&s)){if(s.ACLineStatus<2)a[3]=s.ACLineStatus;if(s.BatteryLifePercent<=100)a[4]=s.BatteryLifePercent;}
}
void model_info(wchar_t* model,wchar_t* cpu,wchar_t* vendor){DWORD sz=510;
    RegGetValueW(HKEY_LOCAL_MACHINE,L"HARDWARE\\DESCRIPTION\\System\\BIOS",L"SystemManufacturer",RRF_RT_REG_SZ,nullptr,vendor,&sz);sz=510;
    RegGetValueW(HKEY_LOCAL_MACHINE,L"HARDWARE\\DESCRIPTION\\System\\BIOS",L"SystemProductName",RRF_RT_REG_SZ,nullptr,model,&sz);sz=510;
    RegGetValueW(HKEY_LOCAL_MACHINE,L"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0",L"ProcessorNameString",RRF_RT_REG_SZ,nullptr,cpu,&sz);
}
int process_list(wchar_t* buf,int cap,int full){
    auto snap=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0);if(snap==INVALID_HANDLE_VALUE)return -1;
    DWORD foreground=0;GetWindowThreadProcessId(GetForegroundWindow(),&foreground);int used=0;
    PROCESSENTRY32W pe{sizeof(pe)};if(Process32FirstW(snap,&pe))do{
        wchar_t path[2048]{};DWORD sz=2048;if(full){auto handle=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,false,pe.th32ProcessID);if(handle){QueryFullProcessImageNameW(handle,0,path,&sz);CloseHandle(handle);}}
        auto text=path[0]?path:pe.szExeFile;int n=(int)wcslen(text);if(used+n+2>=cap){CloseHandle(snap);return -1;}
        buf[used++]=pe.th32ProcessID==foreground?'*':' ';memcpy(buf+used,text,n*sizeof(wchar_t));used+=n;buf[used++]=L'\n';
    }while(Process32NextW(snap,&pe));CloseHandle(snap);return used;
}
}

