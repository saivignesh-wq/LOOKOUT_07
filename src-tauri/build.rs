fn main() {
    if std::env::var_os("CARGO_FEATURE_NATIVE_CPP").is_some() {
        let lib_dir = std::env::var("LOOKOUT_NATIVE_LIB_DIR")
            .unwrap_or_else(|_| "../native/build".to_string());
        println!("cargo:rustc-link-search=native={}", lib_dir);
        println!("cargo:rustc-link-lib=dylib=lookout_core");
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
            println!("cargo:rustc-link-arg=-Wl,-rpath,{}", lib_dir);
        }
        println!("cargo:rerun-if-env-changed=LOOKOUT_NATIVE_LIB_DIR");
    }
    tauri_build::build()
}
