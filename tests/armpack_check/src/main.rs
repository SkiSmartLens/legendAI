mod models {
    #[allow(dead_code)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub enum Engine {
        Bitnet,
        Gguf,
    }
    #[allow(dead_code)]
    pub struct ModelSpec {
        pub engine: Engine,
        pub url: Option<&'static str>,
        pub sha256: &'static str,
        pub name: &'static str,
    }
}

mod verify {
    pub fn remember(_file: &std::path::Path, _sha256: &str) {}
}

#[allow(dead_code)]
#[path = "../../../src-tauri/src/armpack.rs"]
mod armpack;

fn main() {
    let path = std::env::args().nth(1).expect("usage: armpack_check <model.gguf>");
    let n = armpack::repack_file(std::path::Path::new(&path)).expect("repack failed");
    println!("Repacked {n} I2_S tensors for ARM: {path}");
}
