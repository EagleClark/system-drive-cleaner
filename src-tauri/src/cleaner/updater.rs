use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::AppHandle;

const RELEASES_API: &str =
  "https://api.github.com/repos/EagleClark/system-drive-cleaner/releases/latest";
const RELEASE_DOWNLOAD_PREFIX: &str =
  "https://github.com/EagleClark/system-drive-cleaner/releases/download/";
const UPDATE_DIR_NAME: &str = "PurgePopUpdate";
const INSTALLER_FILE_NAME: &str = "PurgePop-setup.exe";
const MAX_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
const MAX_NOTES_CHARS: usize = 4000;
const USER_AGENT: &str = concat!("PurgePop/", env!("CARGO_PKG_VERSION"));

/// 更新信息。只有存在新版且发布页带有可校验安装包时才允许应用内自动下载。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
  pub has_update: bool,
  pub current_version: String,
  pub latest_version: String,
  pub name: String,
  pub notes: String,
  pub published_at: String,
  pub html_url: String,
  pub asset_name: Option<String>,
  pub asset_url: Option<String>,
  pub asset_size: u64,
  pub asset_digest: Option<String>,
  pub download_available: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadState {
  /// idle / downloading / verifying / ready / error
  pub status: String,
  pub downloaded_bytes: u64,
  pub total_bytes: u64,
  pub version: Option<String>,
  pub installer_path: Option<String>,
  pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSnapshot {
  pub info: Option<UpdateInfo>,
  pub download: UpdateDownloadState,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
  tag_name: String,
  #[serde(default)]
  name: Option<String>,
  #[serde(default)]
  body: Option<String>,
  #[serde(default)]
  html_url: Option<String>,
  #[serde(default)]
  published_at: Option<String>,
  #[serde(default)]
  assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize, Clone)]
struct GithubAsset {
  name: String,
  browser_download_url: String,
  #[serde(default)]
  size: u64,
  #[serde(default)]
  digest: Option<String>,
}

#[derive(Default)]
struct UpdateStore {
  info: Option<UpdateInfo>,
  download: UpdateDownloadState,
}

impl Default for UpdateDownloadState {
  fn default() -> Self {
    Self {
      status: "idle".into(),
      downloaded_bytes: 0,
      total_bytes: 0,
      version: None,
      installer_path: None,
      message: None,
    }
  }
}

fn store() -> &'static Mutex<UpdateStore> {
  static STORE: OnceLock<Mutex<UpdateStore>> = OnceLock::new();
  STORE.get_or_init(|| Mutex::new(UpdateStore::default()))
}

fn snapshot_locked(guard: &UpdateStore) -> UpdateSnapshot {
  UpdateSnapshot {
    info: guard.info.clone(),
    download: guard.download.clone(),
  }
}

pub fn snapshot() -> UpdateSnapshot {
  let guard = store()
    .lock()
    .unwrap_or_else(|poisoned| poisoned.into_inner());
  snapshot_locked(&guard)
}

fn is_download_active(status: &str) -> bool {
  status == "downloading" || status == "verifying"
}

fn parse_release_version(tag: &str) -> Result<Version, String> {
  Version::parse(tag.trim().trim_start_matches(['v', 'V']))
    .map_err(|_| format!("无法解析发布版本号：{tag}"))
}

fn select_installer(release: &GithubRelease) -> Option<GithubAsset> {
  let is_installer = |asset: &&GithubAsset| {
    let name = asset.name.to_lowercase();
    name.ends_with("_x64-setup.exe") && !name.contains("tide")
  };
  release
    .assets
    .iter()
    .filter(is_installer)
    .find(|asset| asset.name.to_lowercase().contains("purgepop"))
    .or_else(|| release.assets.iter().find(is_installer))
    .cloned()
}

fn parse_sha256_digest(input: Option<&str>) -> Option<[u8; 32]> {
  let text = input?.trim().to_lowercase();
  let hex = text.strip_prefix("sha256:")?;
  if hex.len() != 64 || !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
    return None;
  }
  let mut result = [0u8; 32];
  for (index, byte) in result.iter_mut().enumerate() {
    *byte = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16).ok()?;
  }
  Some(result)
}

fn truncate_chars(text: &str, limit: usize) -> String {
  if text.chars().count() <= limit {
    return text.to_string();
  }
  let mut result: String = text.chars().take(limit).collect();
  result.push_str("\n…");
  result
}

fn network_error(error: reqwest::Error) -> String {
  if error.is_timeout() {
    "连接更新服务超时，请稍后重试。".into()
  } else if error.is_connect() {
    "无法连接 GitHub 更新服务，请检查网络或代理设置后重试。".into()
  } else {
    format!("更新请求失败：{error}")
  }
}

async fn github_error_message(response: reqwest::Response) -> String {
  let status = response.status();
  let message = response
    .json::<serde_json::Value>()
    .await
    .ok()
    .and_then(|value| {
      value
        .pointer("/message")
        .and_then(|text| text.as_str())
        .map(str::to_string)
    })
    .unwrap_or_default();
  let lower = message.to_lowercase();
  if status.as_u16() == 403 && lower.contains("rate limit") {
    return "GitHub 更新服务请求过于频繁，请稍后重试。".into();
  }
  if status.as_u16() == 404 {
    return "尚未发布可用的更新版本。".into();
  }
  if message.trim().is_empty() {
    format!("检查更新失败（HTTP {}）。", status.as_u16())
  } else {
    format!("检查更新失败（HTTP {}）：{message}", status.as_u16())
  }
}

fn build_release_info(
  current_version: &Version,
  release: GithubRelease,
) -> Result<UpdateInfo, String> {
  let latest = parse_release_version(&release.tag_name)?;
  let has_update = latest > *current_version;
  let installer = select_installer(&release);
  let asset = installer.as_ref();
  let digest = asset.and_then(|asset| asset.digest.clone());
  let digest_valid = parse_sha256_digest(digest.as_deref()).is_some();
  let url_valid = asset
    .map(|asset| asset.browser_download_url.starts_with(RELEASE_DOWNLOAD_PREFIX))
    .unwrap_or(false);
  let download_available = has_update && asset.is_some() && url_valid && digest_valid;
  let html_url = release
    .html_url
    .unwrap_or_else(|| format!("https://github.com/EagleClark/system-drive-cleaner/releases/tag/{}", release.tag_name));

  Ok(UpdateInfo {
    has_update,
    current_version: current_version.to_string(),
    latest_version: latest.to_string(),
    name: release
      .name
      .filter(|name| !name.trim().is_empty())
      .unwrap_or_else(|| format!("C-Drive PurgePop v{latest}")),
    notes: truncate_chars(release.body.as_deref().unwrap_or(""), MAX_NOTES_CHARS),
    published_at: release.published_at.unwrap_or_default(),
    html_url,
    asset_name: asset.map(|asset| asset.name.clone()),
    asset_url: if download_available {
      asset.map(|asset| asset.browser_download_url.clone())
    } else {
      None
    },
    asset_size: asset.map(|asset| asset.size).unwrap_or(0),
    asset_digest: if digest_valid { digest } else { None },
    download_available,
  })
}

/// 通过 GitHub Releases API 检查最新稳定版；结果保存在进程内供下载/安装使用。
pub async fn check_update(app: &AppHandle) -> Result<UpdateInfo, String> {
  {
    let guard = store()
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    if is_download_active(&guard.download.status) {
      return Err("正在下载更新，请稍候再检查。".into());
    }
  }

  let current_version = app.package_info().version.clone();
  let client = reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(20))
    .timeout(Duration::from_secs(30))
    .user_agent(USER_AGENT)
    .build()
    .map_err(|error| format!("无法初始化更新请求：{error}"))?;

  let response = client
    .get(RELEASES_API)
    .header(reqwest::header::ACCEPT, "application/vnd.github+json")
    .send()
    .await
    .map_err(network_error)?;

  if !response.status().is_success() {
    return Err(github_error_message(response).await);
  }

  let release: GithubRelease = response
    .json()
    .await
    .map_err(|error| format!("更新信息解析失败：{error}"))?;
  let info = build_release_info(&current_version, release)?;

  {
    let mut guard = store()
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.info = Some(info.clone());
    let same_version = guard.download.version.as_deref() == Some(info.latest_version.as_str());
    if !same_version || !info.has_update {
      guard.download = UpdateDownloadState::default();
    }
  }

  Ok(info)
}

fn update_dir() -> PathBuf {
  std::env::temp_dir().join(UPDATE_DIR_NAME)
}

fn installer_path() -> PathBuf {
  update_dir().join(INSTALLER_FILE_NAME)
}

fn set_download_state(update: impl FnOnce(&mut UpdateDownloadState)) {
  let mut guard = store()
    .lock()
    .unwrap_or_else(|poisoned| poisoned.into_inner());
  update(&mut guard.download);
}

fn error_message_from_request(error: reqwest::Error) -> String {
  network_error(error)
}

async fn download_and_verify(info: UpdateInfo) -> Result<PathBuf, String> {
  let url = info
    .asset_url
    .clone()
    .ok_or_else(|| "当前版本没有可自动下载的安装包。".to_string())?;
  let expected = parse_sha256_digest(info.asset_digest.as_deref())
    .ok_or_else(|| "发布页缺少安装包校验值，无法自动下载。".to_string())?;

  let directory = update_dir();
  fs::create_dir_all(&directory).map_err(|error| format!("无法创建更新目录：{error}"))?;
  let path = installer_path();
  let _ = fs::remove_file(&path);

  let client = reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(20))
    .timeout(Duration::from_secs(600))
    .user_agent(USER_AGENT)
    .build()
    .map_err(|error| format!("无法初始化下载请求：{error}"))?;

  let mut response = client
    .get(&url)
    .header(reqwest::header::ACCEPT, "application/octet-stream")
    .send()
    .await
    .map_err(error_message_from_request)?;

  if !response.status().is_success() {
    return Err(format!("下载更新失败（HTTP {}）。", response.status().as_u16()));
  }

  let total = response.content_length().unwrap_or(info.asset_size);
  set_download_state(|download| {
    download.total_bytes = total;
  });

  let mut file = fs::File::create(&path).map_err(|error| format!("无法创建临时文件：{error}"))?;
  let mut hasher = Sha256::new();
  let mut downloaded = 0u64;

  while let Some(chunk) = response.chunk().await.map_err(error_message_from_request)? {
    downloaded = downloaded.saturating_add(chunk.len() as u64);
    if downloaded > MAX_DOWNLOAD_BYTES {
      drop(file);
      let _ = fs::remove_file(&path);
      return Err("更新文件超过允许的大小，已中止下载。".into());
    }
    file
      .write_all(&chunk)
      .map_err(|error| format!("写入更新文件失败：{error}"))?;
    hasher.update(&chunk);
    set_download_state(|download| {
      download.downloaded_bytes = downloaded;
    });
  }

  file
    .flush()
    .map_err(|error| format!("写入更新文件失败：{error}"))?;
  drop(file);

  set_download_state(|download| {
    download.status = "verifying".into();
    download.downloaded_bytes = downloaded;
  });

  let actual: [u8; 32] = hasher.finalize().into();
  if actual != expected {
    let _ = fs::remove_file(&path);
    return Err("更新文件校验失败，已删除下载的文件，请稍后重试。".into());
  }

  Ok(path)
}

/// 开始后台下载；返回当前进度快照，前端通过 get_update_state 轮询。
pub fn start_download() -> Result<UpdateSnapshot, String> {
  let (snapshot, info) = {
    let mut guard = store()
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    let info = guard
      .info
      .clone()
      .ok_or_else(|| "请先检查更新。".to_string())?;
    if !info.has_update {
      return Err("当前没有可安装的更新。".into());
    }
    if !info.download_available {
      return Err("当前发布没有可自动安装的安装包，请前往发布页手动下载。".into());
    }
    if is_download_active(&guard.download.status) {
      return Ok(snapshot_locked(&guard));
    }
    if guard.download.status == "ready"
      && guard.download.version.as_deref() == Some(info.latest_version.as_str())
      && installer_path().is_file()
    {
      return Ok(snapshot_locked(&guard));
    }

    guard.download = UpdateDownloadState {
      status: "downloading".into(),
      downloaded_bytes: 0,
      total_bytes: info.asset_size,
      version: Some(info.latest_version.clone()),
      installer_path: None,
      message: None,
    };
    (snapshot_locked(&guard), info)
  };

  tauri::async_runtime::spawn(async move {
    match download_and_verify(info.clone()).await {
      Ok(path) => {
        set_download_state(|download| {
          download.status = "ready".into();
          download.installer_path = Some(path.to_string_lossy().to_string());
          download.message = None;
        });
      }
      Err(error) => {
        set_download_state(|download| {
          download.status = "error".into();
          download.message = Some(error);
        });
      }
    }
  });

  Ok(snapshot)
}

fn hex_encode(bytes: &[u8]) -> String {
  use std::fmt::Write as _;
  let mut output = String::with_capacity(bytes.len() * 2);
  for byte in bytes {
    let _ = write!(output, "{byte:02x}");
  }
  output
}

fn verify_installer_file(path: &Path, expected_digest: &str) -> Result<(), String> {
  let expected = parse_sha256_digest(Some(expected_digest))
    .ok_or_else(|| "缺少有效的安装包校验值。".to_string())?;
  let bytes = fs::read(path).map_err(|error| format!("无法读取更新安装包：{error}"))?;
  let actual: [u8; 32] = Sha256::digest(&bytes).into();
  if actual != expected {
    return Err(format!(
      "更新安装包校验不一致（{}），已拒绝安装。",
      hex_encode(&actual[..4])
    ));
  }
  Ok(())
}

#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> {
  use std::os::windows::ffi::OsStrExt;
  std::ffi::OsStr::new(text)
    .encode_wide()
    .chain(std::iter::once(0))
    .collect()
}

#[cfg(windows)]
fn launch_installer(path: &Path) -> Result<(), String> {
  use std::os::windows::ffi::OsStrExt;
  use windows_sys::Win32::UI::Shell::ShellExecuteW;
  use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOW;

  let file: Vec<u16> = path
    .as_os_str()
    .encode_wide()
    .chain(std::iter::once(0))
    .collect();
  let operation = wide("open");
  let parameters = wide("/P /UPDATE /R");
  let result = unsafe {
    ShellExecuteW(
      std::ptr::null_mut(),
      operation.as_ptr(),
      file.as_ptr(),
      parameters.as_ptr(),
      std::ptr::null(),
      SW_SHOW,
    )
  };
  if result as isize <= 32 {
    return Err(format!(
      "无法启动更新安装程序（错误码 {}）。",
      result as isize
    ));
  }
  Ok(())
}

#[cfg(not(windows))]
fn launch_installer(_path: &Path) -> Result<(), String> {
  Err("自动更新仅支持 Windows。".into())
}

/// 校验并启动安装程序，然后退出当前进程；安装程序会以被动模式完成升级并重启应用。
pub fn install() -> Result<(), String> {
  if cfg!(debug_assertions) {
    return Err("开发模式下不支持自动安装更新，请使用打包后的应用测试。".into());
  }

  let (path, digest) = {
    let guard = store()
      .lock()
      .unwrap_or_else(|poisoned| poisoned.into_inner());
    if guard.download.status != "ready" {
      return Err("更新安装包尚未下载完成。".into());
    }
    let path = installer_path();
    let info = guard
      .info
      .as_ref()
      .ok_or_else(|| "缺少更新信息，请重新检查更新。".to_string())?;
    if guard.download.installer_path.as_deref() != Some(path.to_string_lossy().as_ref()) {
      return Err("更新安装包路径异常，请重新下载。".into());
    }
    let digest = info
      .asset_digest
      .clone()
      .ok_or_else(|| "缺少安装包校验值。".to_string())?;
    (path, digest)
  };

  if !path.is_file() {
    return Err("更新安装包不存在，请重新下载。".into());
  }
  verify_installer_file(&path, &digest)?;
  launch_installer(&path)?;
  // 安装程序会通过 Restart Manager 关闭当前进程；这里直接退出，避免锁住待替换的文件。
  std::process::exit(0);
}

#[cfg(test)]
mod tests {
  use super::*;

  fn release_with_assets(assets: Vec<GithubAsset>) -> GithubRelease {
    GithubRelease {
      tag_name: "v0.14.0".into(),
      name: Some("C-Drive PurgePop v0.14.0".into()),
      body: Some("更新说明".into()),
      html_url: Some("https://example.invalid/release".into()),
      published_at: Some("2026-12-28T00:00:00Z".into()),
      assets,
    }
  }

  fn installer_asset(name: &str, url: &str, digest: Option<&str>) -> GithubAsset {
    GithubAsset {
      name: name.into(),
      browser_download_url: url.into(),
      size: 1024,
      digest: digest.map(str::to_string),
    }
  }

  #[test]
  fn compares_release_versions_and_requires_newer_semver() {
    let current = Version::parse("0.13.0").unwrap();
    assert_eq!(parse_release_version("v0.14.0").unwrap(), Version::new(0, 14, 0));
    assert_eq!(parse_release_version("0.13.0").unwrap(), Version::new(0, 13, 0));
    assert!(parse_release_version("not-a-version").is_err());

    let release = release_with_assets(Vec::new());
    let info = build_release_info(&current, release).unwrap();
    assert!(info.has_update);
    assert!(!info.download_available);
  }

  #[test]
  fn only_accepts_own_release_installer_with_valid_digest() {
    let digest = format!("sha256:{}", "a".repeat(64));
    let url = format!(
      "{RELEASE_DOWNLOAD_PREFIX}v0.14.0/C-Drive.PurgePop_0.14.0_x64-setup.exe"
    );
    let current = Version::parse("0.13.0").unwrap();

    let valid = release_with_assets(vec![
      installer_asset(
        "C-Drive.PurgePop_0.14.0_x64-setup.exe",
        &url,
        Some(&digest),
      ),
    ]);
    let info = build_release_info(&current, valid).unwrap();
    assert!(info.download_available);
    assert_eq!(info.asset_name.as_deref(), Some("C-Drive.PurgePop_0.14.0_x64-setup.exe"));

    let foreign = release_with_assets(vec![installer_asset(
      "C-Drive.PurgePop_0.14.0_x64-setup.exe",
      "https://evil.example/installer.exe",
      Some(&digest),
    )]);
    let info = build_release_info(&current, foreign).unwrap();
    assert!(!info.download_available);

    let no_digest = release_with_assets(vec![installer_asset(
      "C-Drive.PurgePop_0.14.0_x64-setup.exe",
      &url,
      None,
    )]);
    let info = build_release_info(&current, no_digest).unwrap();
    assert!(!info.download_available);
  }

  #[test]
  fn already_current_version_is_not_an_update() {
    let current = Version::parse("0.14.0").unwrap();
    let release = release_with_assets(Vec::new());
    let info = build_release_info(&current, release).unwrap();
    assert!(!info.has_update);
  }

  #[test]
  fn digest_parser_is_strict() {
    assert!(parse_sha256_digest(Some(&format!("sha256:{}", "A".repeat(64)))).is_some());
    assert!(parse_sha256_digest(Some(&format!("sha256:{}", "a".repeat(63)))).is_none());
    assert!(parse_sha256_digest(Some(&format!("md5:{}", "a".repeat(64)))).is_none());
    assert!(parse_sha256_digest(None).is_none());
  }

  #[test]
  fn installer_digest_mismatch_is_rejected() {
    let directory =
      std::env::temp_dir().join(format!("purgepop-update-test-{}", std::process::id()));
    fs::create_dir_all(&directory).unwrap();
    let path = directory.join("installer.exe");
    fs::write(&path, b"installer-bytes").unwrap();
    let actual = Sha256::digest(b"installer-bytes");
    let digest = format!("sha256:{}", hex_encode(&actual));
    assert!(verify_installer_file(&path, &digest).is_ok());
    assert!(verify_installer_file(
      &path,
      &format!("sha256:{}", "0".repeat(64))
    )
    .is_err());
    let _ = fs::remove_dir_all(&directory);
  }

  #[cfg(debug_assertions)]
  #[test]
  fn install_is_disabled_in_debug_builds() {
    assert!(install().unwrap_err().contains("开发模式"));
  }
}
