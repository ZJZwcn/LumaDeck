fn main() {
    println!("cargo:rerun-if-changed=native");
    println!("cargo:rerun-if-changed=vendor");
    println!("cargo:rerun-if-changed=assets/icon.ico");
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .flag("/EHsc")
        .flag("/utf-8")
        .warnings(false)
        .include("vendor/alienfan-SDK_v2")
        .include("vendor/AlienRGB_SDK")
        .file("vendor/alienfan-SDK_v2/alienfan-SDK.cpp")
        .file("vendor/AlienRGB_SDK/AlienRGB_SDK.cpp")
        .file("native/bridge.cpp")
        .file("native/permissions.cpp")
        .compile("alien");
    cc::Build::new()
        .cpp(true)
        .std("c++20")
        .flag("/EHsc")
        .flag("/utf-8")
        .file("native/glass.cpp")
        .compile("glass");
    for lib in [
        "d3d11",
        "d3dcompiler",
        "windowsapp",
        "coremessaging",
        "d2d1",
        "ole32",
        "oleaut32",
        "wbemuuid",
        "hid",
        "setupapi",
        "advapi32",
        "shell32",
        "user32",
        "gdi32",
        "pdh",
        "powrprof",
        "uuid",
        "comctl32",
    ] {
        println!("cargo:rustc-link-lib={lib}");
    }
    if std::path::Path::new("assets/icon.ico").exists() {
        winresource::WindowsResource::new()
            .set_icon("assets/icon.ico")
            .set("ProductName", "LumaDeck 澄控")
            .set("FileDescription", "澄控 · 设备控制台")
            .compile()
            .unwrap();
    }
}
