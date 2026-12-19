// This surface is private to the native window. No desktop pixels cross the WebView IPC.
#pragma once
#include <d3d11.h>
#include <d3dcompiler.h>
#include <dxgi1_2.h>
#include <dwmapi.h>
#include <algorithm>
#include <cmath>
#include <cstring>

namespace lens {
using namespace winrt;
using namespace winrt::Windows::UI::Composition;
struct Scene {
    float width, height, scale, frost;
    float x, y, light, opening;
    float vx, vy, hover, button;
};
static_assert(sizeof(Scene) == 48);

// Allocate exactly one client-sized DIB. The DC never selects an object owned
// by another process. The bitmap is erased before being released.
struct Tile {
    HDC dc{};
    HBITMAP bitmap{};
    HGDIOBJ previous{};
    void* bits{};
    unsigned width{}, height{};
    void init(unsigned w, unsigned h) {
        width = w; height = h;
        BITMAPINFO info{};
        info.bmiHeader = { sizeof(BITMAPINFOHEADER), LONG(w), -LONG(h), 1, 32, BI_RGB };
        dc = CreateCompatibleDC(nullptr);
        check_bool(dc != nullptr);
        bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
        check_bool(bitmap && bits);
        previous = SelectObject(dc, bitmap);
        check_bool(previous && previous != HGDI_ERROR);
    }
    void copy(POINT origin) {
        HDC screen = GetDC(nullptr);
        check_bool(screen != nullptr);
        BOOL ok = BitBlt(dc, 0, 0, width, height, screen, origin.x, origin.y, SRCCOPY | CAPTUREBLT);
        ReleaseDC(nullptr,screen);
        check_bool(ok && GdiFlush());
    }
    ~Tile() {
        if (bits) SecureZeroMemory(bits, static_cast<size_t>(width)*height*4);
        if (previous) SelectObject(dc,previous);
        if (bitmap) DeleteObject(bitmap);
        if (dc) DeleteDC(dc);
    }
};

// A composition swap chain is below the transparent WebView glyphs. The shader
// and device can be reused across widget visits, but source frames cannot.
struct Renderer {
    com_ptr<ID3D11Device> device;
    com_ptr<ID3D11DeviceContext> ctx;
    com_ptr<IDXGIFactory2> factory;
    com_ptr<ID3D11VertexShader> vs;
    com_ptr<ID3D11PixelShader> ps;
    com_ptr<ID3D11Buffer> constants;
    com_ptr<ID3D11SamplerState> sampler;
    Renderer(const void* source, size_t len) {
        D3D_FEATURE_LEVEL feature = D3D_FEATURE_LEVEL_11_0;
        check_hresult(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            &feature,1,D3D11_SDK_VERSION,device.put(),nullptr,ctx.put()));
        com_ptr<IDXGIAdapter> adapter;
        check_hresult(device.as<IDXGIDevice>()->GetAdapter(adapter.put()));
        check_hresult(adapter->GetParent(__uuidof(IDXGIFactory2),factory.put_void()));
        auto compile = [&](const char* entry,const char* model) {
            com_ptr<ID3DBlob> code, errors;
            check_hresult(D3DCompile(source,len,nullptr,nullptr,nullptr,entry,model,
                D3DCOMPILE_OPTIMIZATION_LEVEL3,0,code.put(),errors.put()));
            return code;
        };
        auto vertex = compile("vs","vs_5_0"), pixel = compile("ps","ps_5_0");
        check_hresult(device->CreateVertexShader(vertex->GetBufferPointer(),vertex->GetBufferSize(),nullptr,vs.put()));
        check_hresult(device->CreatePixelShader(pixel->GetBufferPointer(),pixel->GetBufferSize(),nullptr,ps.put()));
        D3D11_BUFFER_DESC b{};
        b.ByteWidth = sizeof(Scene); b.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
        check_hresult(device->CreateBuffer(&b,nullptr,constants.put()));
        D3D11_SAMPLER_DESC s{};
        s.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        s.AddressU = s.AddressV = s.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        s.MaxLOD = D3D11_FLOAT32_MAX;
        s.ComparisonFunc = D3D11_COMPARISON_NEVER;
        check_hresult(device->CreateSamplerState(&s,sampler.put()));
    }
};

struct Surface {
    Renderer& gpu;
    HWND hwnd;
    Tile tile;
    CompositionSurfaceBrush brush{nullptr};
    com_ptr<IDXGISwapChain1> chain;
    com_ptr<ID3D11RenderTargetView> target;
    com_ptr<ID3D11Texture2D> source;
    com_ptr<ID3D11ShaderResourceView> view;
    ULONGLONG start{}, last{}, sampled{};
    POINT previous{};
    Scene scene{};
    bool excluded{};
    bool activeMotion{};
    Surface(Renderer& renderer, HWND window, const Compositor& compositor, unsigned w, unsigned h)
        : gpu(renderer), hwnd(window) {
        tile.init(w,h);
        DXGI_SWAP_CHAIN_DESC1 desc{};
        desc.Width = w; desc.Height = h; desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.SampleDesc.Count = 1; desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.BufferCount = 2; desc.Scaling = DXGI_SCALING_STRETCH;
        desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
        desc.AlphaMode = DXGI_ALPHA_MODE_PREMULTIPLIED;
        check_hresult(gpu.factory->CreateSwapChainForComposition(gpu.device.get(),&desc,nullptr,chain.put()));
        com_ptr<ID3D11Texture2D> buffer;
        check_hresult(chain->GetBuffer(0,__uuidof(ID3D11Texture2D),buffer.put_void()));
        check_hresult(gpu.device->CreateRenderTargetView(buffer.get(),nullptr,target.put()));
        D3D11_TEXTURE2D_DESC tex{};
        tex.Width = w; tex.Height = h; tex.Format = desc.Format;
        tex.ArraySize = 1; tex.SampleDesc.Count = 1;
        tex.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        tex.MiscFlags = D3D11_RESOURCE_MISC_GENERATE_MIPS;
        check_hresult(gpu.device->CreateTexture2D(&tex,nullptr,source.put()));
        check_hresult(gpu.device->CreateShaderResourceView(source.get(),nullptr,view.put()));
        auto interop = compositor.as<ABI::Windows::UI::Composition::ICompositorInterop>();
        ICompositionSurface surface{nullptr};
        check_hresult(interop->CreateCompositionSurfaceForSwapChain(chain.get(),
            reinterpret_cast<ABI::Windows::UI::Composition::ICompositionSurface**>(put_abi(surface))));
        brush = compositor.CreateSurfaceBrush(surface);
        brush.Stretch(CompositionStretch::Fill);
    }
    void exclude(bool value) {
        if (excluded == value) return;
        check_bool(SetWindowDisplayAffinity(hwnd,value ? WDA_EXCLUDEFROMCAPTURE : WDA_NONE));
        excluded = value;
        if (value) {
            DWORD actual{};
            check_bool(GetWindowDisplayAffinity(hwnd,&actual));
            if (actual != WDA_EXCLUDEFROMCAPTURE) throw hresult_error(E_NOTIMPL);
            check_hresult(DwmFlush());
        }
    }
    ~Surface() {
        if (excluded) SetWindowDisplayAffinity(hwnd,WDA_NONE);
        gpu.ctx->ClearState();
        gpu.ctx->Flush();
    }
    void draw() {
        auto& ctx = gpu.ctx;
        ctx->UpdateSubresource(gpu.constants.get(),0,nullptr,&scene,0,0);
        D3D11_VIEWPORT viewport{0,0,float(tile.width),float(tile.height),0,1};
        ctx->RSSetViewports(1,&viewport);
        auto rt = target.get(); auto texture = view.get();
        auto sampler = gpu.sampler.get(); auto cb = gpu.constants.get();
        ctx->OMSetRenderTargets(1,&rt,nullptr);
        ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        ctx->VSSetShader(gpu.vs.get(),nullptr,0);
        ctx->PSSetShader(gpu.ps.get(),nullptr,0);
        ctx->PSSetConstantBuffers(0,1,&cb);
        ctx->PSSetSamplers(0,1,&sampler);
        ctx->PSSetShaderResources(0,1,&texture);
        ctx->Draw(3,0);
        texture = nullptr;
        ctx->PSSetShaderResources(0,1,&texture);
        check_hresult(chain->Present(0,0));
    }
    void tick(POINT origin,float scale,float frost,bool light,bool motion,HWND lab) {
        // Only the fixture can expose a frozen frame for visual inspection. It
        // stops reading the screen BEFORE lifting capture exclusion.
        if (lab && GetPropW(lab,L"LumaDeck.Freeze")) { exclude(false); return; }
        exclude(true);
        ULONGLONG now = GetTickCount64();
        if (!start) { start = now; previous = origin; }
        bool moved = origin.x != previous.x || origin.y != previous.y;
        if (last && now-last<14 && !moved && scene.frost==frost && scene.light==float(light)) return;
        bool refresh = !sampled || moved || now-sampled>=82;
        if (refresh) {
            tile.copy(origin);
            gpu.ctx->UpdateSubresource(source.get(),0,nullptr,tile.bits,tile.width*4,0);
            gpu.ctx->GenerateMips(view.get());
            sampled = now;
        }
        float w = tile.width/scale, h = tile.height/scale;
        POINT cursor{};
        bool over = motion && GetCursorPos(&cursor) && GetAncestor(WindowFromPoint(cursor),GA_ROOT)==hwnd;
        float px = over ? (cursor.x-origin.x)/scale : w*0.16f;
        float py = over ? (cursor.y-origin.y)/scale : -h*0.34f;
        if (lab) {
            int fixture = int(INT_PTR(GetPropW(lab,L"LumaDeck.Light")));
            over = fixture && motion;
            px = fixture==2 ? w*0.9f : w*0.16f;
            py = fixture==2 ? h*0.8f : -h*0.34f;
        }
        float t = motion && last ? 1-std::exp(-float(now-last)/56.f) : 1;
        activeMotion = false;
        auto ease = [&](float from,float to) {
            if (std::abs(from-to)<0.009f || t>=1) return to;
            activeMotion = true;
            return from+(to-from)*t;
        };
        float opening = motion ? std::max(0.f,1-(now-start)/420.f) : 0.f;
        if (lab && motion && GetPropW(lab,L"LumaDeck.Split")) opening = 1;
        float button = 0;
        if (over && py>13 && py<41) for (float x : {w-35,w-67,w-99}) if (std::abs(px-x)<13) button=x;
        auto speed = [&](LONG diff) {return motion ? std::clamp(diff/(12*scale),-1.f,1.f) : 0.f;};
        Scene next{w,h,scale,frost,ease(scene.x,px),ease(scene.y,py),float(light),opening,
            ease(scene.vx,speed(origin.x-previous.x)),ease(scene.vy,speed(origin.y-previous.y)),
            ease(scene.hover,float(over)),button};
        activeMotion |= opening>0;
        last = now; previous = origin;
        if (refresh || std::memcmp(&next,&scene,sizeof(Scene))) { scene=next; draw(); }
    }
};
}
