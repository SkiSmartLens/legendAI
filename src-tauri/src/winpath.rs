//! Windows user folders with non-English letters (C:\Users\José, C:\Users\Иван, C:\Users\张伟).
//!
//! Downloads live in app data (C:\Users\<name>\AppData\Roaming\...) and the installer puts the app,
//! with its bundled model, in C:\Users\<name>\AppData\Local\Programs, so on Windows every model path
//! holds the user's folder name. What each program does with such a path (read in their source):
//!
//! - bitnet-server (BitNet's llama.cpp fork): `int main(int argc, char** argv)`, so Windows hands it
//!   the arguments in the old "ANSI" code page (letters it can't show become `?`), and the model is
//!   opened by `ggml_fopen`, which reads the name as UTF-8 and calls `_wfopen`. Any non-English
//!   letter in the path breaks it, even é on an English Windows. This is the one that failed.
//! - gguf-server (llama.cpp v1.1.1): same code, but its build embeds a manifest that makes UTF-8 the
//!   process code page (common/win-app.manifest), so it works on Windows 10 version 1903 and later.
//!   Older Windows ignores that manifest.
//! - sd-cli (stable-diffusion.cpp): reads its arguments with GetCommandLineW and opens files with
//!   `u8path`, so it copes. The voice engine (whisper.cpp, in the app) turns the UTF-8 path into
//!   UTF-16 itself, but only for letters up to U+FFFF; anything beyond throws (see `library_path`).
//! - cloudflared (Go), Python, Node and plugins get their arguments as UTF-16 through CreateProcessW
//!   and read them as Unicode, so they are fine.
//!
//! The fix, for the engine programs: start the program *in* the model's folder (the working folder is
//! handed over as UTF-16, which Windows always gets right) and pass each file as a path relative to
//! that folder. The part with the user's name is shared by every file the app uses, so it drops out
//! of the relative paths, which are then plain English letters ("model.gguf", "..\pictures\1.png").
//! This needs no Windows setting, moves no files and works for bundled and downloaded models alike.
//! Where a relative path still has other letters (the app installed in a folder with such a name,
//! say), the Windows short name (8.3, like JOSE~1) is tried; drives can have those switched off, so
//! that is only the fallback. If neither works, the engine isn't started and a plain message says why.
//! Not chosen: moving models to an English-named folder such as ProgramData (multi-GB moves, shared
//! folder permissions, a second place to clean up) and patching the engines' source.
//!
//! On macOS and Linux paths are bytes and everything already works, so nothing is changed there.

use std::path::{Component, Path, PathBuf};

/// The flags after which the engines take a file path (llama.cpp, BitNet and sd-cli).
const PATH_FLAGS: &[&str] = &["-m", "--model", "--mmproj", "-md", "--model-draft", "--diffusion-model", "--llm", "--vae", "-o", "--output", "--lora-scaled"];

/// The file part of an argument: llama.cpp's `--lora-scaled FILE:SCALE` carries the scale after the
/// last colon (so `C:\...\a.gguf:1.5` still has its drive letter). Other arguments are the file itself.
fn file_part<'a>(flag: &str, arg: &'a str) -> (&'a str, &'a str) {
    if flag == "--lora-scaled" {
        if let Some(i) = arg.rfind(':') {
            if arg[i + 1..].parse::<f32>().is_ok() {
                return (&arg[..i], &arg[i..]);
            }
        }
    }
    (arg, "")
}

/// What to start an engine with: the arguments, and the folder to start it in (None = unchanged).
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub cwd: Option<PathBuf>,
    pub args: Vec<String>,
}

fn same(a: &std::ffi::OsStr, b: &std::ffi::OsStr, ignore_case: bool) -> bool {
    a == b || (ignore_case && a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase())
}

/// `target` written relative to the folder `base` ("..\pictures\1.png"), worked out from the names
/// alone. None when they are on different drives or a path isn't a plain absolute one.
pub fn relative(base: &Path, target: &Path) -> Option<PathBuf> {
    let base = dunce::simplified(base);
    let target = dunce::simplified(target);
    if !base.is_absolute() || !target.is_absolute() {
        return None;
    }
    fn clean(p: &Path) -> Option<Vec<Component<'_>>> {
        let mut v = vec![];
        for c in p.components() {
            match c {
                Component::CurDir => {}
                Component::ParentDir => return None,
                c => v.push(c),
            }
        }
        Some(v)
    }
    let (b, t) = (clean(base)?, clean(target)?);
    let ignore_case = cfg!(windows); // Windows folder names ignore case
    let mut n = 0;
    while n < b.len() && n < t.len() && same(b[n].as_os_str(), t[n].as_os_str(), ignore_case) {
        n += 1;
    }
    // The drive and root ("C:\\" or "/") must be the same, or no relative path leads there.
    let roots = |v: &[Component<'_>]| v.iter().take_while(|c| !matches!(c, Component::Normal(_))).count();
    if roots(&b) != roots(&t) || n < roots(&b) {
        return None;
    }
    let mut out = PathBuf::new();
    for _ in n..b.len() {
        out.push("..");
    }
    for c in &t[n..] {
        out.push(c.as_os_str());
    }
    if out.as_os_str().is_empty() {
        return None; // the target is the folder itself
    }
    Some(out)
}

fn trouble(file: &Path) -> String {
    let folder = file.parent().unwrap_or(file).display();
    format!(
        "The AI engine can't open its files in \"{folder}\", because the folder name has letters it can't read, \
         and Windows has short folder names switched off on that drive. Install New Horizon in a folder whose name \
         uses only English letters (for example C:\\NewHorizon), then try again."
    )
}

/// Choose how to hand the engine its files. Paths that are plain English letters stay as they are.
/// For the rest the engine starts in the folder of the first such file and gets relative paths, or
/// short names (`short`) where a relative path would still have other letters.
pub fn plan(args: &[String], short: &dyn Fn(&Path) -> Option<PathBuf>) -> Result<Plan, String> {
    let file = |i: usize| file_part(if i > 0 { &args[i - 1] } else { "" }, &args[i]);
    let is_path = |i: usize| i > 0 && PATH_FLAGS.contains(&args[i - 1].as_str()) && Path::new(file(i).0).is_absolute();
    let first = (0..args.len()).find(|&i| is_path(i) && !args[i].is_ascii());
    let Some(first) = first else {
        return Ok(Plan { cwd: None, args: args.to_vec() });
    };
    let cwd = dunce::simplified(Path::new(file(first).0)).parent().map(Path::to_path_buf);
    let mut out = args.to_vec();
    for (i, arg) in args.iter().enumerate() {
        if !is_path(i) || arg.is_ascii() {
            continue;
        }
        let (name, rest) = file(i);
        let p = Path::new(name);
        let rel = cwd.as_deref().and_then(|d| relative(d, p)).map(|r| r.to_string_lossy().into_owned());
        let new = match rel.filter(|r| r.is_ascii()) {
            Some(r) => r,
            None => match short(p).map(|s| s.to_string_lossy().into_owned()).filter(|s| s.is_ascii()) {
                Some(s) => s,
                None => return Err(trouble(p)),
            },
        };
        out[i] = format!("{new}{rest}");
    }
    Ok(Plan { cwd, args: out })
}

/// `plan` with Windows' short names, on Windows only. Elsewhere the arguments go unchanged.
pub fn for_engine(args: Vec<String>) -> Result<Plan, String> {
    if cfg!(windows) {
        plan(&args, &short_path)
    } else {
        Ok(Plan { cwd: None, args })
    }
}

/// A path for whisper.cpp (in the app): it converts UTF-8 to UTF-16 with `codecvt_utf8<wchar_t>`, which
/// throws, and would take the app down, on a letter above U+FFFF (some rare Chinese names, emoji). For
/// such a path use the short name, or refuse with a message.
pub fn library_path(p: &Path, short: &dyn Fn(&Path) -> Option<PathBuf>) -> Result<PathBuf, String> {
    let fits = |p: &Path| p.to_string_lossy().chars().all(|c| (c as u32) <= 0xFFFF);
    if fits(p) {
        return Ok(p.to_path_buf());
    }
    match short(p).filter(|s| fits(s)) {
        Some(s) => Ok(s),
        None => Err(trouble(p).replace("The AI engine", "The speech engine")),
    }
}

/// `library_path` with Windows' short names, on Windows only.
pub fn for_library(p: &Path) -> Result<PathBuf, String> {
    if cfg!(windows) {
        library_path(p, &short_path)
    } else {
        Ok(p.to_path_buf())
    }
}

/// The Windows short (8.3) name of a path, like C:\Users\JOSE~1\AppData\... None where Windows has
/// none. A file that doesn't exist yet (an output) gets its folder's short name. Windows returns the
/// long name unchanged when short names are switched off, which callers catch by checking the letters.
#[cfg(windows)]
pub fn short_path(p: &Path) -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    #[link(name = "kernel32")]
    extern "system" {
        fn GetShortPathNameW(long: *const u16, short: *mut u16, len: u32) -> u32;
    }
    if !p.exists() {
        let (parent, name) = (p.parent()?, p.file_name()?);
        return short_path(parent).map(|d| d.join(name));
    }
    let wide: Vec<u16> = p.as_os_str().encode_wide().chain(Some(0)).collect();
    // SAFETY: `wide` is NUL-terminated; a null buffer with length 0 asks for the needed size.
    let need = unsafe { GetShortPathNameW(wide.as_ptr(), std::ptr::null_mut(), 0) };
    if need == 0 {
        return None;
    }
    let mut buf = vec![0u16; need as usize];
    // SAFETY: `buf` has room for `need` u16s, as passed.
    let got = unsafe { GetShortPathNameW(wide.as_ptr(), buf.as_mut_ptr(), need) };
    if got == 0 || got >= need {
        return None;
    }
    buf.truncate(got as usize);
    Some(PathBuf::from(OsString::from_wide(&buf)))
}

#[cfg(not(windows))]
pub fn short_path(_p: &Path) -> Option<PathBuf> {
    None
}

/// One line of a program's output as text. Programs on Windows often write in the console's old
/// code page (the command prompt's `cd` and `dir` do), which isn't UTF-8, so a folder like
/// C:\Users\José came out as "Jos�" and the terminal lost track of it. UTF-8 stays as it is.
pub fn decode_line(bytes: &[u8]) -> String {
    if bytes.contains(&0) {
        if let Some(s) = utf16_line(bytes) {
            return s;
        }
    }
    // A zero left over from the end of a UTF-16 line before ("\n\0" split at "\n").
    let bytes = bytes.strip_prefix(&[0]).unwrap_or(bytes);
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_string();
    }
    #[cfg(windows)]
    if let Some(s) = from_code_page(bytes, 1 /* CP_OEMCP */) {
        return s;
    }
    String::from_utf8_lossy(bytes).into_owned()
}

/// Reads one line of a program's output into `buf` (appended; the count read, 0 at the end), like
/// `read_until(b'\n')`, except for UTF-16 (`cmd /U`, the terminal's folder line): there a line ends with
/// the two bytes "\n\0", and a lone "\n" byte is part of a letter (上 is 0A 4E, ਕ is 15 0A), so a folder
/// like C:\Users\上海 was cut in two and the terminal lost track of it (n-review3).
pub fn read_line<R: std::io::BufRead>(r: &mut R, buf: &mut Vec<u8>) -> std::io::Result<usize> {
    let start = buf.len();
    loop {
        if r.read_until(b'\n', buf)? == 0 || !buf.ends_with(b"\n") {
            break; // the end of the output
        }
        let line = &buf[start..];
        if !looks_utf16(&line[..line.len() - 1]) {
            break; // plain text: the "\n" ends it
        }
        let low_byte = (line.len() - 1) % 2 == 0;
        match r.fill_buf()?.first() {
            None => break,
            Some(0) if low_byte => {
                buf.push(0);
                r.consume(1);
                break;
            }
            Some(_) => {} // inside a letter: read on
        }
    }
    Ok(buf.len() - start)
}

/// Most 2-byte units have a zero high byte (UTF-16 of mostly plain letters), and there is at least one.
fn looks_utf16(b: &[u8]) -> bool {
    let units = b.len() / 2;
    units >= 2 && b.chunks_exact(2).filter(|c| c[1] == 0 && c[0] != 0).count() * 2 >= units
}

/// A line written as UTF-16 (`cmd /U`): mostly plain letters, so every other byte is zero.
fn utf16_line(bytes: &[u8]) -> Option<String> {
    let b = bytes.strip_prefix(&[0]).unwrap_or(bytes);
    let b = b.strip_suffix(b"\n\0").or_else(|| b.strip_suffix(b"\n")).unwrap_or(b);
    if b.len() < 4 || b.len() % 2 != 0 {
        return None;
    }
    let units: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let plain = units.iter().filter(|&&u| (1..0x80).contains(&u)).count();
    if plain * 2 < units.len() || units.contains(&0) {
        return None;
    }
    String::from_utf16(&units).ok().map(|s| s.trim_end_matches(['\r', '\n']).to_string())
}

#[cfg(windows)]
fn from_code_page(bytes: &[u8], code_page: u32) -> Option<String> {
    #[link(name = "kernel32")]
    extern "system" {
        fn MultiByteToWideChar(cp: u32, flags: u32, src: *const u8, src_len: i32, dst: *mut u16, dst_len: i32) -> i32;
    }
    let len = i32::try_from(bytes.len()).ok()?;
    if len == 0 {
        return Some(String::new());
    }
    // SAFETY: `bytes` holds `len` bytes; a null buffer with length 0 asks for the needed size.
    let need = unsafe { MultiByteToWideChar(code_page, 0, bytes.as_ptr(), len, std::ptr::null_mut(), 0) };
    if need <= 0 {
        return None;
    }
    let mut buf = vec![0u16; need as usize];
    // SAFETY: `buf` has room for `need` u16s, as passed.
    let got = unsafe { MultiByteToWideChar(code_page, 0, bytes.as_ptr(), len, buf.as_mut_ptr(), need) };
    if got <= 0 {
        return None;
    }
    buf.truncate(got as usize);
    Some(String::from_utf16_lossy(&buf))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An absolute path on this computer from its parts (C:\a\b on Windows, /a/b elsewhere).
    fn abs(parts: &[&str]) -> PathBuf {
        let mut p = PathBuf::from(if cfg!(windows) { "C:\\" } else { "/" });
        for x in parts {
            p.push(x);
        }
        p
    }
    fn s(p: &Path) -> String {
        p.to_string_lossy().into_owned()
    }
    fn no_short(_: &Path) -> Option<PathBuf> {
        None
    }
    fn rel(parts: &[&str]) -> String {
        s(&parts.iter().collect::<PathBuf>())
    }

    const NAMES: &[&str] = &["José", "Иван", "张伟", "Zoë Ångström", "Ελένη", "محمد", "😀"];

    #[test]
    fn relative_paths() {
        let base = abs(&["Users", "José", "AppData", "Roaming", "nh", "models"]);
        let same_dir = abs(&["Users", "José", "AppData", "Roaming", "nh", "models", "m.gguf"]);
        assert_eq!(relative(&base, &same_dir), Some(PathBuf::from("m.gguf")));
        let pic = abs(&["Users", "José", "AppData", "Roaming", "nh", "pictures", "1.png"]);
        assert_eq!(relative(&base, &pic).map(|p| s(&p)), Some(rel(&["..", "pictures", "1.png"])));
        let res = abs(&["Users", "José", "AppData", "Local", "Programs", "New Horizon", "resources", "models"]);
        let r = relative(&res, &same_dir).unwrap();
        assert_eq!(s(&r), rel(&["..", "..", "..", "..", "..", "Roaming", "nh", "models", "m.gguf"]));
        assert!(s(&r).is_ascii());
        // The folder itself, a relative input and ".." inside a path give nothing.
        assert_eq!(relative(&base, &base), None);
        assert_eq!(relative(&base, Path::new("m.gguf")), None);
        assert_eq!(relative(&base, &base.join("..").join("x")), None);
        // "." parts are ignored.
        assert_eq!(relative(&base, &base.join(".").join("m.gguf")), Some(PathBuf::from("m.gguf")));
        #[cfg(windows)]
        {
            assert_eq!(relative(Path::new("C:\\a"), Path::new("D:\\a\\b")), None);
            assert_eq!(relative(Path::new("C:\\Users\\JOSÉ"), Path::new("c:\\users\\josé\\m.gguf")), Some(PathBuf::from("m.gguf")));
            assert_eq!(relative(Path::new("\\\\?\\C:\\Users\\José"), Path::new("C:\\Users\\José\\m.gguf")), Some(PathBuf::from("m.gguf")));
        }
    }

    #[test]
    fn plain_paths_are_left_alone() {
        let args: Vec<String> = vec!["-m".into(), s(&abs(&["Users", "Jose", "m.gguf"])), "--port".into(), "8080".into()];
        assert_eq!(plan(&args, &no_short).unwrap(), Plan { cwd: None, args: args.clone() });
        assert_eq!(for_engine(args.clone()).unwrap().args, args);
    }

    #[test]
    fn every_name_becomes_plain_letters() {
        for name in NAMES {
            let models = abs(&["Users", name, "AppData", "Roaming", "com.newhorizon.app", "models"]);
            let args: Vec<String> = vec![
                "-m".into(),
                s(&models.join("ggml-model-i2_s.gguf")),
                "--mmproj".into(),
                s(&models.join("mmproj.gguf")),
                "-md".into(),
                s(&models.join("draft.gguf")),
                "--alias".into(),
                "new-horizon".into(),
            ];
            let p = plan(&args, &no_short).unwrap();
            assert_eq!(p.cwd.as_deref(), Some(models.as_path()), "{name}");
            assert_eq!(p.args[1], "ggml-model-i2_s.gguf");
            assert_eq!(p.args[3], "mmproj.gguf");
            assert_eq!(p.args[5], "draft.gguf");
            assert_eq!(p.args[7], "new-horizon");
            assert!(p.args.iter().all(|a| a.is_ascii()), "{name}: {:?}", p.args);
            // The relative paths point at the same files from the new working folder.
            assert_eq!(p.cwd.unwrap().join(&p.args[1]), models.join("ggml-model-i2_s.gguf"));
        }
    }

    #[test]
    fn a_lora_keeps_its_scale() {
        for name in NAMES {
            let models = abs(&["Users", name, "AppData", "Roaming", "com.newhorizon.app", "models"]);
            let args: Vec<String> = vec![
                "-m".into(),
                s(&models.join("m.gguf")),
                "--lora-scaled".into(),
                format!("{}:1.5", s(&models.join("v2.gguf"))),
            ];
            let p = plan(&args, &no_short).unwrap();
            assert_eq!(p.args[3], "v2.gguf:1.5", "{name}");
        }
        let plain = abs(&["Users", "Jose", "v2.gguf"]);
        assert_eq!(file_part("--lora-scaled", &format!("{}:1.5", s(&plain))), (s(&plain).as_str(), ":1.5"));
        assert_eq!(file_part("-m", "a:1.5"), ("a:1.5", ""));
    }

    #[test]
    fn bundled_model_and_downloads_in_other_folders() {
        let res = abs(&["Users", "Иван", "AppData", "Local", "Programs", "New Horizon", "resources", "models"]);
        let data = abs(&["Users", "Иван", "AppData", "Roaming", "nh"]);
        let args: Vec<String> = vec![
            "-m".into(),
            s(&res.join("bitnet.gguf")),
            "--mmproj".into(),
            s(&data.join("models").join("p.gguf")),
        ];
        let p = plan(&args, &no_short).unwrap();
        assert_eq!(p.cwd.as_deref(), Some(res.as_path()));
        assert_eq!(p.args[1], "bitnet.gguf");
        assert!(p.args[3].is_ascii() && p.args[3].starts_with(".."), "{}", p.args[3]);
        // sd-cli: models, then the output picture in another folder; the prompt is never touched.
        let args: Vec<String> = vec![
            "--diffusion-model".into(),
            s(&data.join("models").join("z.gguf")),
            "-p".into(),
            "a cat at /Users/Иван".into(),
            "-o".into(),
            s(&data.join("pictures").join("1.png")),
        ];
        let p = plan(&args, &no_short).unwrap();
        assert_eq!(p.args[1], "z.gguf");
        assert_eq!(p.args[3], "a cat at /Users/Иван");
        assert_eq!(p.args[5], rel(&["..", "pictures", "1.png"]));
    }

    #[test]
    fn short_names_then_a_plain_message() {
        // The app installed in a folder with such a name, the downloads elsewhere: the relative path
        // still has the letters, so the short name is used, and without one there is a message.
        let res = abs(&["Programmes", "Нью", "models"]);
        let data = abs(&["Users", "Zoë", "models"]);
        let args: Vec<String> = vec!["-m".into(), s(&res.join("a.gguf")), "--mmproj".into(), s(&data.join("b.gguf"))];
        let short = |p: &Path| -> Option<PathBuf> { Some(PathBuf::from(s(p).replace("Zoë", "ZOE~1"))) };
        let p = plan(&args, &short).unwrap();
        assert_eq!(p.args[1], "a.gguf");
        assert_eq!(p.args[3], s(&abs(&["Users", "ZOE~1", "models", "b.gguf"])));
        // Short names switched off: Windows hands back the long name, which still has the letters.
        let off = |p: &Path| -> Option<PathBuf> { Some(p.to_path_buf()) };
        let e = plan(&args, &off).unwrap_err();
        assert!(e.contains("English letters") && e.contains("Zoë"), "{e}");
        assert!(!e.contains('\u{2014}'), "no em dash in messages");
        assert!(plan(&args, &no_short).is_err());
    }

    #[test]
    fn non_ascii_file_name() {
        let d = abs(&["Users", "张伟", "models"]);
        let args: Vec<String> = vec!["-m".into(), s(&d.join("模型.gguf"))];
        assert!(plan(&args, &no_short).is_err());
        let short = |_: &Path| Some(abs(&["Users", "D8F2~1", "models", "8A4B~1.GGU"]));
        assert_eq!(plan(&args, &short).unwrap().args[1], s(&abs(&["Users", "D8F2~1", "models", "8A4B~1.GGU"])));
    }

    #[test]
    fn whisper_paths() {
        let ok = abs(&["Users", "José", "models", "ggml-base.en.bin"]);
        assert_eq!(library_path(&ok, &no_short).unwrap(), ok);
        let wide = abs(&["Users", "😀", "models", "ggml-base.en.bin"]);
        assert!(library_path(&wide, &no_short).unwrap_err().contains("speech engine"));
        let short = |_: &Path| Some(abs(&["Users", "7E1F~1", "models", "ggml-base.en.bin"]));
        assert!(s(&library_path(&wide, &short).unwrap()).contains("7E1F~1"));
        assert_eq!(for_library(&ok).unwrap(), ok);
    }

    #[test]
    fn output_lines() {
        assert_eq!(decode_line(b"hello"), "hello");
        assert_eq!(decode_line("C:\\Users\\José".as_bytes()), "C:\\Users\\José");
        // Not UTF-8: never fails, and keeps the plain letters around it.
        let d = decode_line(b"C:\\Users\\Jos\x82\\Documents");
        assert!(d.starts_with("C:\\Users\\Jos") && d.ends_with("\\Documents"), "{d}");
        // UTF-16 from `cmd /U`, split at "\n" with its zero byte left over for the next line.
        let mut w: Vec<u8> = "C:\\Users\\Иван 张伟\\Ünï\r\n".encode_utf16().flat_map(u16::to_le_bytes).collect();
        let rest = w.split_off(w.len() - 1);
        assert_eq!(decode_line(&w), "C:\\Users\\Иван 张伟\\Ünï");
        assert_eq!(rest, [0]);
        assert_eq!(decode_line(&[0, b'o', b'k']), "ok");
        // Plain text is never taken for UTF-16.
        assert_eq!(decode_line(b"abcdef\n"), "abcdef\n");
    }

    /// The terminal's output: the command's own lines, then the folder as UTF-16 from `cmd /U`. Letters
    /// such as 上 (0A 4E) and ਕ (15 0A) hold the byte "\n" and must not cut the folder line (n-review3).
    #[test]
    fn utf16_folder_lines_with_a_newline_byte_inside_a_letter() {
        let mut out = b"hello\r\nMARK \r\n".to_vec();
        for l in ["C:\\Users\\\u{4e0a}\u{6d77}\\\u{0a15}", "D:\\\u{5c0a}"] {
            out.extend(format!("{l}\r\n").encode_utf16().flat_map(u16::to_le_bytes));
        }
        let expected = ["hello", "MARK ", "C:\\Users\\\u{4e0a}\u{6d77}\\\u{0a15}", "D:\\\u{5c0a}"];
        let lines = |split: &dyn Fn(&mut std::io::BufReader<&[u8]>, &mut Vec<u8>) -> usize| {
            // A tiny buffer, so the output arrives in pieces cut anywhere.
            let mut r = std::io::BufReader::with_capacity(3, &out[..]);
            let (mut v, mut buf) = (Vec::new(), Vec::new());
            while split(&mut r, &mut buf) > 0 {
                v.push(decode_line(&buf).trim_end_matches(['\n', '\r']).to_string());
                buf.clear();
            }
            v
        };
        assert_eq!(lines(&|r, b| read_line(r, b).unwrap()), expected);
        // Reading up to each "\n" byte, as the terminal did before, cut the folder apart.
        assert_ne!(lines(&|r, b| std::io::BufRead::read_until(r, b'\n', b).unwrap()), expected);
    }

    /// The real thing on Windows: a folder named with such letters, an engine-style start in it with a
    /// relative name, and the short-name lookup.
    #[cfg(windows)]
    #[test]
    fn windows_folder_with_non_english_letters() {
        use std::process::Command;
        let root = std::env::temp_dir().join(format!("nh-winpath-{}", std::process::id()));
        let dir = root.join("José Иван 张伟").join("models");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("model.gguf");
        std::fs::write(&file, b"GGUF-test-bytes").unwrap();
        let args: Vec<String> = vec!["-m".into(), file.to_string_lossy().into_owned()];
        let p = for_engine(args).unwrap();
        assert_eq!(p.args[1], "model.gguf");
        let cwd = p.cwd.clone().unwrap();
        assert_eq!(std::fs::read(cwd.join(&p.args[1])).unwrap(), b"GGUF-test-bytes");
        // A program started in that folder opens the file by its plain relative name.
        let out = Command::new("cmd").args(["/D", "/C", "type", &p.args[1]]).current_dir(&cwd).output().unwrap();
        assert!(String::from_utf8_lossy(&out.stdout).contains("GGUF-test-bytes"), "{out:?}");
        // The terminal's `cd` line comes back as the real folder name.
        let out = Command::new("cmd").args(["/D", "/C", "cd"]).current_dir(&dir).output().unwrap();
        let line = decode_line(out.stdout.trim_ascii_end());
        let printed = PathBuf::from(line.trim());
        if printed.is_dir() {
            assert_eq!(dunce::simplified(&printed.canonicalize().unwrap()), dunce::simplified(&dir.canonicalize().unwrap()));
        } else {
            // The console code page can't show these letters at all ("?"): nothing to decode then.
            assert!(line.contains('?'), "{line}");
        }
        // Short names: either plain letters that reach the same file, or the long name when switched off.
        if let Some(sp) = short_path(&file) {
            if sp.to_string_lossy().is_ascii() {
                assert_eq!(std::fs::read(&sp).unwrap(), b"GGUF-test-bytes");
            } else {
                assert_eq!(dunce::simplified(&sp), dunce::simplified(&file));
            }
        }
        let out_file = dir.join("not-made-yet.png");
        if let Some(sp) = short_path(&out_file) {
            assert!(sp.ends_with("not-made-yet.png"));
        }
        // Free space is found for such a folder too (models.rs, used before every download).
        assert!(crate::models::free_space(&dir).is_some_and(|b| b > 0));
        let _ = std::fs::remove_dir_all(&root);
    }
}
