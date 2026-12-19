// Normal windows use the live DWM backdrop. The widget can opt into a private GPU surface.
#define NOMINMAX
#include <windows.h>
#include <initguid.h>
#include <d2d1effects.h>
#include <DispatcherQueue.h>
#include <windows.graphics.effects.interop.h>
#include <windows.ui.composition.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Graphics.Effects.h>
#include <winrt/Windows.System.h>
#include <winrt/Windows.UI.Composition.h>
#include <winrt/Windows.UI.Composition.Desktop.h>
#include <memory>
#include "lens.hpp"

namespace {
using namespace winrt;
using namespace winrt::Windows::UI::Composition;
using namespace winrt::Windows::Graphics::Effects;
using namespace winrt::Windows::System;
namespace effects = ABI::Windows::Graphics::Effects;

// Adapt Direct2D's Gaussian blur to Composition without a Win2D runtime dependency.
struct Blur : implements<Blur, IGraphicsEffect, IGraphicsEffectSource,
                                effects::IGraphicsEffectD2D1Interop> {
    IGraphicsEffectSource input{CompositionEffectSourceParameter{L"Behind"}};
    hstring name{L"Glass"};
    hstring Name() const { return name; }
    void Name(hstring const& s) { name = s; }
    HRESULT __stdcall GetEffectId(GUID* id) noexcept final {
        *id = CLSID_D2D1GaussianBlur;
        return S_OK;
    }
    HRESULT __stdcall GetNamedPropertyMapping(LPCWSTR key, UINT* index,
        effects::GRAPHICS_EFFECT_PROPERTY_MAPPING* mapping) noexcept final {
        if (_wcsicmp(key, L"BlurAmount")) return E_INVALIDARG;
        *index = D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION;
        *mapping = effects::GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
        return S_OK;
    }
    HRESULT __stdcall GetPropertyCount(UINT* count) noexcept final { *count = 3; return S_OK; }
    HRESULT __stdcall GetProperty(UINT i, ABI::Windows::Foundation::IPropertyValue** out) noexcept final try {
        using winrt::Windows::Foundation::PropertyValue;
        if (i > 2) return E_INVALIDARG;
        auto value = i == 0 ? PropertyValue::CreateSingle(0.f) :
            PropertyValue::CreateUInt32(i == 1 ? static_cast<UINT>(D2D1_GAUSSIANBLUR_OPTIMIZATION_BALANCED)
                                               : static_cast<UINT>(D2D1_BORDER_MODE_HARD));
        return winrt::get_unknown(value)->QueryInterface(IID_PPV_ARGS(out));
    } catch (...) { return to_hresult(); }
    HRESULT __stdcall GetSourceCount(UINT* count) noexcept final { *count = 1; return S_OK; }
    HRESULT __stdcall GetSource(UINT i, effects::IGraphicsEffectSource** out) noexcept final {
        if (i) return E_INVALIDARG;
        copy_to_abi(input, *reinterpret_cast<void**>(out));
        return S_OK;
    }
};

struct Backdrop {
    DispatcherQueueController queue{nullptr};
    Compositor compositor{nullptr};
    Desktop::DesktopWindowTarget target{nullptr};
    SpriteVisual layer{nullptr};
    CompositionEffectBrush brush{nullptr};
    HWND window{};
    std::unique_ptr<lens::Renderer> renderer;
    std::unique_ptr<lens::Surface> lensSurface;
    void releaseSurface() noexcept {
        lensSurface.reset();
        DWMNCRENDERINGPOLICY policy=DWMNCRP_USEWINDOWSTYLE;
        DwmSetWindowAttribute(window,DWMWA_NCRENDERING_POLICY,&policy,sizeof(policy));
    }
    void stop() {
        if (!lensSurface) return;
        releaseSurface();
        layer.Brush(brush);
    }
    explicit Backdrop(HWND hwnd) : window(hwnd) {
        if (!DispatcherQueue::GetForCurrentThread()) {
            DispatcherQueueOptions options{sizeof(options), DQTYPE_THREAD_CURRENT, DQTAT_COM_STA};
            check_hresult(CreateDispatcherQueueController(options,
                reinterpret_cast<ABI::Windows::System::IDispatcherQueueController**>(put_abi(queue))));
        }
        compositor = Compositor{};
        auto interop = compositor.as<ABI::Windows::UI::Composition::Desktop::ICompositorDesktopInterop>();
        check_hresult(interop->CreateDesktopWindowTarget(hwnd, FALSE,
            reinterpret_cast<ABI::Windows::UI::Composition::Desktop::IDesktopWindowTarget**>(put_abi(target))));
        auto factory = compositor.CreateEffectFactory(make<Blur>(), {L"Glass.BlurAmount"});
        brush = factory.CreateBrush();
        brush.SetSourceParameter(L"Behind", compositor.CreateHostBackdropBrush());
        layer = compositor.CreateSpriteVisual();
        layer.RelativeSizeAdjustment({1.f, 1.f});
        layer.Brush(brush);
        layer.Opacity(0.f);
        target.Root(layer);
    }
};
}

extern "C" void* glass_create(HWND hwnd) noexcept try {
    return new Backdrop(hwnd);
} catch (...) { return nullptr; }

extern "C" bool glass_update(void* ptr, float sigma, float opacity) noexcept try {
    auto& glass = *static_cast<Backdrop*>(ptr);
    glass.stop();
    glass.brush.Properties().InsertScalar(L"Glass.BlurAmount", sigma);
    glass.layer.Opacity(opacity);
    return true;
} catch (...) { return false; }

extern "C" void glass_destroy(void* ptr) noexcept {
    delete static_cast<Backdrop*>(ptr);
}

// 0 = wait, 1 = live, 2 = animating; an HRESULT indicates fallback to DWM.
extern "C" int glass_frame(void* ptr, const void* shader, size_t len, float scale,
    float amount, bool light, bool motion, bool test) noexcept try {
    auto& g = *static_cast<Backdrop*>(ptr);
    HWND hwnd = g.window;
    RECT r{}; POINT p{}; DWORD cloaked{};
    if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || !GetClientRect(hwnd,&r) || !ClientToScreen(hwnd,&p)
        || FAILED(DwmGetWindowAttribute(hwnd,DWMWA_CLOAKED,&cloaked,sizeof(cloaked))) || cloaked
        || scale<=0 || std::abs(r.right/scale-338)>2 || std::abs(r.bottom/scale-178)>2
        || r.right>2048 || r.bottom>1080) {
        g.stop(); return 0;
    }
    HWND lab = nullptr;
    if (test) {
        lab = FindWindowW(nullptr,L"LumaDeck Glass Lab");
        RECT box{};
        if (!lab || !IsWindowVisible(lab) || !GetWindowRect(lab,&box) || p.x<box.left || p.y<box.top
            || p.x+r.right>box.right || p.y+r.bottom>box.bottom || !GetPropW(lab,L"LumaDeck.Ready")) {
            g.stop(); return 0;
        }
    }
    if (!g.renderer) g.renderer = std::make_unique<lens::Renderer>(shader,len);
    if (g.lensSurface && (g.lensSurface->tile.width!=UINT(r.right) || g.lensSurface->tile.height!=UINT(r.bottom))) g.stop();
    bool first = !g.lensSurface;
    if (first) g.lensSurface = std::make_unique<lens::Surface>(*g.renderer,hwnd,g.compositor,r.right,r.bottom);
    g.lensSurface->tick(p,scale,amount,light,motion,lab);
    if (first) {
        DWMNCRENDERINGPOLICY policy=DWMNCRP_DISABLED;
        DwmSetWindowAttribute(hwnd,DWMWA_NCRENDERING_POLICY,&policy,sizeof(policy));
        g.layer.Brush(g.lensSurface->brush);
        g.layer.Opacity(1);
    }
    return g.lensSurface->activeMotion ? 2 : 1;
} catch (...) {
    auto error = winrt::to_hresult();
    auto& g = *static_cast<Backdrop*>(ptr);
    g.releaseSurface();
    g.renderer.reset();
    try { g.layer.Brush(g.brush); } catch (...) {}
    return error;
}
