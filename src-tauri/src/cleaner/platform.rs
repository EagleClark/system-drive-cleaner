use crate::cleaner::types::DriveInfo;
use std::collections::HashSet;
use std::ffi::OsStr;
use std::fs;
#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows_sys::Win32::UI::Shell::{
  IsUserAnAdmin, SHEmptyRecycleBinW, SHQueryRecycleBinW, ShellExecuteW, SHQUERYRBINFO,
};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

pub fn now_millis() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|duration| duration.as_millis() as u64)
    .unwrap_or_default()
}

/// 当前应用进程的会话标识。同一进程内的页面重新加载保持不变，
/// 应用重启后变化，用来判断缓存中的 AI 候选是否仍对应当前后端状态。
pub fn session_id() -> &'static str {
  static SESSION: OnceLock<String> = OnceLock::new();
  SESSION
    .get_or_init(|| format!("{}-{}", std::process::id(), now_millis()))
    .as_str()
}

#[cfg(test)]
pub fn test_temp_path(label: &str) -> PathBuf {
  use std::sync::atomic::{AtomicU64, Ordering};
  static COUNTER: AtomicU64 = AtomicU64::new(0);
  let serial = COUNTER.fetch_add(1, Ordering::Relaxed);
  std::env::temp_dir().join(format!(
    "drivetidy-test-{label}-{}-{}-{}",
    std::process::id(),
    now_millis(),
    serial
  ))
}

pub fn modified_millis(metadata: &fs::Metadata) -> u64 {
  metadata
    .modified()
    .ok()
    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
    .map(|duration| duration.as_millis() as u64)
    .unwrap_or_default()
}

pub fn env_path(name: &str) -> Option<PathBuf> {
  std::env::var_os(name)
    .filter(|value| !value.is_empty())
    .map(PathBuf::from)
}

/// 将路径转换为用于比较的规范化字符串：解析符号链接、去掉 `\\?\` 前缀、
/// 统一为反斜杠并转为小写。不存在或无权访问的路径不会因此失败。
pub fn normalize_for_compare(path: &Path) -> String {
  let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
  normalize_text(&resolved.to_string_lossy())
}

/// 只做字符串层面的规范化，不访问文件系统。适用于已经确认不经过重解析点的
/// 扫描路径（例如 AppData 下的候选扫描），避免对每个目录都执行一次 canonicalize。
pub fn normalize_lexical(path: &Path) -> String {
  normalize_text(&path.to_string_lossy())
}

fn normalize_text(input: &str) -> String {
  let mut text = input.replace('/', "\\");
  if let Some(stripped) = text.strip_prefix(r"\\?\") {
    text = stripped.to_string();
  }

  let trimmed = text.trim_end_matches('\\');
  if trimmed.is_empty() {
    text
  } else {
    trimmed.to_string()
  }
  .to_lowercase()
}

pub fn metadata_is_reparse_point(metadata: &fs::Metadata) -> bool {
  #[cfg(windows)]
  {
    use std::os::windows::fs::MetadataExt;
    metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
  }

  #[cfg(not(windows))]
  {
    metadata.file_type().is_symlink()
  }
}

pub fn is_reparse_point(path: &Path) -> bool {
  fs::symlink_metadata(path)
    .map(|metadata| metadata_is_reparse_point(&metadata))
    .unwrap_or(false)
}

/// `ancestor` 是否等于 `descendant` 或为其上级目录。两者都应是规范化的比较字符串。
pub fn path_is_same_or_ancestor(ancestor: &str, descendant: &str) -> bool {
  if ancestor == "c:" || ancestor == "c:\\" {
    return true;
  }

  descendant == ancestor || descendant.starts_with(&format!("{ancestor}\\"))
}

pub fn is_within(path: &Path, parent: &Path) -> bool {
  let path = normalize_for_compare(path);
  let parent = normalize_for_compare(parent);
  path != parent && path_is_same_or_ancestor(&parent, &path)
}

fn push_root(roots: &mut HashSet<String>, path: PathBuf) {
  roots.insert(normalize_for_compare(&path));
}

fn push_text(roots: &mut HashSet<String>, path: &str) {
  roots.insert(normalize_for_compare(Path::new(path)));
}

/// 绝不能作为删除根目录的路径。用于拦截驱动器根、Windows、用户目录、
/// Program Files 等“删掉就会严重破坏系统”的目标，以及它们的祖先。
pub fn is_critical_or_ancestor(path: &Path) -> bool {
  let candidate = normalize_for_compare(path);
  let mut critical = HashSet::new();

  for text in [
    r"C:\",
    r"C:\Windows",
    r"C:\Program Files",
    r"C:\Program Files (x86)",
    r"C:\ProgramData",
    r"C:\Users",
    r"C:\Users\Public",
    r"C:\$Recycle.Bin",
    r"C:\System Volume Information",
    r"C:\Recovery",
    r"C:\Boot",
    r"C:\EFI",
    r"C:\Config.Msi",
    r"C:\Windows.old",
  ] {
    push_text(&mut critical, text);
  }

  for name in [
    "WINDIR",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMDATA",
    "USERPROFILE",
    "PUBLIC",
    "LOCALAPPDATA",
    "APPDATA",
  ] {
    if let Some(path) = env_path(name) {
      push_root(&mut critical, path);
    }
  }

  if let Some(profile) = env_path("USERPROFILE") {
    for child in [
      "Downloads",
      "Desktop",
      "Documents",
      "Pictures",
      "Videos",
      "Music",
      "OneDrive",
      "AppData",
    ] {
      push_root(&mut critical, profile.join(child));
    }
  }

  if let Some(windows) = env_path("WINDIR") {
    for child in [
      "System32",
      "SysWOW64",
      "WinSxS",
      "Installer",
      "Fonts",
      "Boot",
      "servicing",
      "SystemApps",
      "Web",
      "Registration",
    ] {
      push_root(&mut critical, windows.join(child));
    }
  }

  if let Some(local) = env_path("LOCALAPPDATA") {
    for name in ["DriveTidy", "PurgePop", "com.eagleclark.drivetidy"] {
      push_root(&mut critical, local.join(name));
    }
  }

  critical
    .iter()
    .any(|root| path_is_same_or_ancestor(&candidate, root))
}

pub fn is_user_admin() -> bool {
  unsafe { IsUserAnAdmin() != 0 }
}

fn wide(text: &str) -> Vec<u16> {
  OsStr::new(text)
    .encode_wide()
    .chain(std::iter::once(0))
    .collect()
}

pub fn get_drive_info() -> Result<DriveInfo, String> {
  let root = wide(r"C:\");
  let mut free_to_caller = 0u64;
  let mut total = 0u64;
  let mut total_free = 0u64;

  let ok = unsafe {
    GetDiskFreeSpaceExW(
      root.as_ptr(),
      &mut free_to_caller,
      &mut total,
      &mut total_free,
    )
  };

  if ok == 0 || total == 0 {
    return Err("无法读取 C 盘容量信息。".into());
  }

  let used = total.saturating_sub(total_free);
  let used_percent = (used as f64 / total as f64) * 100.0;

  Ok(DriveInfo {
    drive: "C:".into(),
    total_bytes: total,
    free_bytes: total_free,
    used_bytes: used,
    used_percent: (used_percent * 10.0).round() / 10.0,
    is_admin: is_user_admin(),
  })
}

pub fn relaunch_as_admin() -> Result<(), String> {
  let exe = std::env::current_exe().map_err(|error| format!("无法定位当前程序：{error}"))?;
  let verb = wide("runas");
  let file = wide(&exe.to_string_lossy());
  let result = unsafe {
    ShellExecuteW(
      std::ptr::null_mut::<std::ffi::c_void>() as HWND,
      verb.as_ptr(),
      file.as_ptr(),
      std::ptr::null(),
      std::ptr::null(),
      SW_SHOWNORMAL,
    )
  };

  if result as isize <= 32 {
    return Err("无法以管理员身份重新启动，可能已取消 UAC 授权。".into());
  }

  Ok(())
}

pub fn empty_recycle_bin() -> Result<(), String> {
  let root = wide(r"C:\");
  // SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND
  let result = unsafe {
    SHEmptyRecycleBinW(
      std::ptr::null_mut::<std::ffi::c_void>() as HWND,
      root.as_ptr(),
      0x0000_0007,
    )
  };

  if result >= 0 {
    Ok(())
  } else {
    Err(format!("清空回收站失败（HRESULT 0x{result:08X}）。"))
  }
}

pub fn open_recycle_bin() -> Result<(), String> {
  Command::new("explorer.exe")
    .arg("shell:RecycleBinFolder")
    .spawn()
    .map_err(|error| format!("无法打开回收站：{error}"))?;
  Ok(())
}

pub fn reveal_in_explorer(path: &Path) -> Result<(), String> {
  if !path.exists() {
    return Err(format!("路径不存在：{}", path.display()));
  }

  let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
  let target = canonical.to_string_lossy();
  let target = target.strip_prefix(r"\\?\").unwrap_or(&target);

  // 只允许在 C 盘上打开位置，避免 UNC / 设备路径触发网络访问或打开其他卷。
  if !target.to_lowercase().starts_with("c:\\") {
    return Err(format!("只允许打开 C 盘上的路径：{}", path.display()));
  }

  let mut command = Command::new("explorer.exe");

  if canonical.is_dir() {
    command.arg(target);
  } else {
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      command.raw_arg(format!("/select,\"{}\"", target));
    }
    #[cfg(not(windows))]
    {
      let parent = canonical.parent().unwrap_or(&canonical);
      command.arg(parent);
    }
  }

  command
    .spawn()
    .map_err(|error| format!("无法打开资源管理器：{error}"))?;
  Ok(())
}

/// 查询 C 盘回收站的总大小与项目数量。失败时返回 None，由调用方退回目录遍历。
pub fn recycle_bin_info() -> Option<(u64, u64)> {
  let root = wide(r"C:\");
  let mut info = SHQUERYRBINFO {
    cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
    i64Size: 0,
    i64NumItems: 0,
  };

  let result = unsafe { SHQueryRecycleBinW(root.as_ptr(), &mut info) };

  if result >= 0 {
    Some((info.i64Size.max(0) as u64, info.i64NumItems.max(0) as u64))
  } else {
    None
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn critical_roots_reject_drive_and_windows() {
    assert!(is_critical_or_ancestor(Path::new(r"C:\")));
    assert!(is_critical_or_ancestor(Path::new(r"C:\Windows")));
    assert!(is_critical_or_ancestor(Path::new(r"C:\Users")));
    assert!(!is_critical_or_ancestor(Path::new(
      r"C:\Users\Public\Downloads\example.tmp"
    )));
  }

  #[test]
  fn normalize_removes_extended_prefix_and_trailing_slash() {
    let normalized = normalize_for_compare(Path::new(r"C:\Windows\"));
    assert_eq!(normalized, "c:\\windows");
  }

  #[test]
  fn within_uses_directory_boundaries() {
    assert!(is_within(
      Path::new(r"C:\Users\Foo\AppData\Local\Cache"),
      Path::new(r"C:\Users\Foo")
    ));
    assert!(!is_within(
      Path::new(r"C:\Users\Foobar\AppData\Local\Cache"),
      Path::new(r"C:\Users\Foo")
    ));
  }

  #[test]
  fn session_identifier_is_stable_and_non_empty() {
    let first = session_id();
    assert!(!first.is_empty());
    assert_eq!(first, session_id());
  }

  #[test]
  fn revealing_missing_path_fails() {
    assert!(reveal_in_explorer(Path::new(r"C:\DriveTidy-path-that-does-not-exist")).is_err());
  }
}
