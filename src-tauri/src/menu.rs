use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Runtime};

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
  let scan = MenuItem::with_id(app, "scan", "重新扫描", true, Some("CmdOrCtrl+R"))?;

  let file_menu = Submenu::with_items(
    app,
    "文件",
    true,
    &[
      &scan,
      &PredefinedMenuItem::separator(app)?,
      &PredefinedMenuItem::quit(app, Some("退出"))?,
    ],
  )?;

  let edit_menu = Submenu::with_items(
    app,
    "编辑",
    true,
    &[
      &PredefinedMenuItem::undo(app, Some("撤销"))?,
      &PredefinedMenuItem::redo(app, Some("重做"))?,
      &PredefinedMenuItem::separator(app)?,
      &PredefinedMenuItem::cut(app, Some("剪切"))?,
      &PredefinedMenuItem::copy(app, Some("复制"))?,
      &PredefinedMenuItem::paste(app, Some("粘贴"))?,
      &PredefinedMenuItem::select_all(app, Some("全选"))?,
    ],
  )?;

  let window_menu = Submenu::with_items(
    app,
    "窗口",
    true,
    &[
      &PredefinedMenuItem::minimize(app, Some("最小化"))?,
      &PredefinedMenuItem::maximize(app, Some("最大化"))?,
      &PredefinedMenuItem::separator(app)?,
      &PredefinedMenuItem::close_window(app, Some("关闭窗口"))?,
    ],
  )?;

  let about = MenuItem::with_id(app, "about", "关于与隐私", true, None::<&str>)?;
  let project = MenuItem::with_id(app, "project", "项目主页", true, None::<&str>)?;

  let help_menu = Submenu::with_items(
    app,
    "帮助",
    true,
    &[
      &about,
      &project,
      &PredefinedMenuItem::separator(app)?,
      &PredefinedMenuItem::about(
        app,
        Some("关于 DriveTidy"),
        Some(tauri::menu::AboutMetadata {
          name: Some("DriveTidy".into()),
          version: Some(env!("CARGO_PKG_VERSION").into()),
          authors: Some(vec!["Eagle Clark".into()]),
          comments: Some("Windows C 盘分级清理与 LLM 辅助研判工具".into()),
          copyright: Some("Copyright © 2026 Eagle Clark".into()),
          license: Some("MIT License".into()),
          website: Some("https://github.com/EagleClark/system-drive-cleaner".into()),
          website_label: Some("项目主页".into()),
          ..Default::default()
        }),
      )?,
    ],
  )?;

  Menu::with_items(app, &[&file_menu, &edit_menu, &window_menu, &help_menu])
}

pub fn handle_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
  match event.id().as_ref() {
    "scan" => {
      let _ = app.emit("menu-scan", ());
    }
    "about" => {
      let _ = app.emit("menu-about", ());
    }
    "project" => {
      let _ = app.emit("menu-project", ());
    }
    _ => {}
  }
}
