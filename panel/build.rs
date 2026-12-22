// Packs Node.js and the web app into the exe, and turns on the modern Windows look.
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
    entries.sort();
    for p in entries {
        if p.is_dir() { walk(&p, out) } else { out.push(p) }
    }
}

fn main() {
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let root = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap()).parent().unwrap().to_path_buf();
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=HUB_NODE");

    let node = std::env::var("HUB_NODE").expect("set HUB_NODE to node.exe (build-exe.ps1 does this)");
    println!("cargo:rerun-if-changed={node}");
    let version = std::process::Command::new(&node).arg("-v").output().expect("node.exe doesn't run");
    let version = String::from_utf8(version.stdout).unwrap().trim().trim_start_matches('v').to_string();
    let bytes = fs::read(&node).unwrap();
    let mut z = flate2::write::DeflateEncoder::new(fs::File::create(out.join("node.z")).unwrap(), flate2::Compression::best());
    z.write_all(&bytes).unwrap();
    z.finish().unwrap();

    let mut files = vec![root.join("package.json")];
    println!("cargo:rerun-if-changed={}", root.join("package.json").display());
    for d in ["server", "public"] {
        println!("cargo:rerun-if-changed={}", root.join(d).display());
        walk(&root.join(d), &mut files);
    }
    let mut hash = DefaultHasher::new();
    let mut list = String::new();
    for f in &files {
        let name = f.strip_prefix(&root).unwrap().to_string_lossy().replace('\\', "/");
        (&name, fs::read(f).unwrap()).hash(&mut hash);
        list += &format!("({name:?}, include_bytes!({:?})),\n", f.to_string_lossy());
    }
    fs::write(
        out.join("bundle.rs"),
        format!(
            "pub const NODE_VERSION: &str = {version:?};\npub const NODE_SIZE: u64 = {};\npub const APP_ID: &str = \"{:016x}\";\n\
             pub const NODE_Z: &[u8] = include_bytes!(concat!(env!(\"OUT_DIR\"), \"/node.z\"));\n\
             pub const FILES: &[(&str, &[u8])] = &[\n{list}];\n",
            bytes.len(),
            hash.finish()
        ),
    )
    .unwrap();

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        embed_manifest::embed_manifest(embed_manifest::new_manifest("ELMNTL.Hub")).expect("couldn't embed the Windows manifest");
    }
}
