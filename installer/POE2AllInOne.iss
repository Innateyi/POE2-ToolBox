; =============================================================================
;  POE2 全能助手 (POE2 All-In-One Toolbox) — Inno Setup 6 安装脚本
;  纯安装版架构：
;    - 程序安装目录（只读）：默认 E:\Program Files\POE2-ToolBox（无 E: 盘自动回退 {autopf}\POE2-ToolBox）
;    - 用户数据目录（可写）：%LOCALAPPDATA%\POE2-ToolBox（卸载时默认保留，防止误删首次基线备份）
;  构建：powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1
; =============================================================================

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef StageDir
  #define StageDir ".."
#endif
#ifndef RepoDir
  #define RepoDir ".."
#endif
#ifndef OutputDir
  #define OutputDir "..\dist_release"
#endif

#define AppName "POE2 全能助手"
#define AppExeName "POE2全能助手.exe"
#define AppPublisher "POE2 ToolBox"
#define AppURL "https://github.com/Innateyi/POE2-ToolBox"

[Setup]
; 固定 AppId，保证新版本安装包可直接覆盖升级
AppId={{8F3B2C41-9D6E-4A57-B0E2-7C1D5A9F4E63}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} v{#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
AppUpdatesURL={#AppURL}
DefaultDirName={code:GetDefaultInstallDir}
DisableDirPage=no
DisableProgramGroupPage=yes
DefaultGroupName={#AppName}
AllowNoIcons=yes
; 默认最低权限（用户自选 Program Files 时可通过覆盖对话框切换管理员模式）
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir={#OutputDir}
OutputBaseFilename=POE2全能助手_Setup_v{#AppVersion}
SetupIconFile={#RepoDir}\client\app_icon.ico
UninstallDisplayIcon={app}\{#AppExeName}
UninstallDisplayName={#AppName}
Compression=lzma2/ultra64
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
CloseApplications=force
CloseApplicationsFilter={#AppExeName}
RestartApplications=no
SetupLogging=yes
VersionInfoVersion={#AppVersion}
VersionInfoDescription={#AppName} 安装程序
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#AppVersion}

[Languages]
Name: "chinesesimplified"; MessagesFile: "ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: checkedonce
Name: "autostart"; Description: "{cm:AutoStartTask}"; GroupDescription: "{cm:OptionalTasks}"; Flags: unchecked

[Files]
; 仅打入 build_installer.ps1 按白名单组装并自检过的 payload（绝不含 backups/cache/reports/tests/源码/node_modules/__pycache__）
; 不加 solidbreak，充分发挥 SolidCompression=yes 跨目录去重压缩（如双份三语词典与 JSON 资产）
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExeName}"; IconFilename: "{app}\{#AppExeName}"
Name: "{group}\浏览器扩展目录 (extension\dist)"; Filename: "{app}\extension\dist"; IconFilename: "{app}\{#AppExeName}"
Name: "{group}\命令行保底入口"; Filename: "{app}\POE2补丁工具箱.bat"; IconFilename: "{app}\{#AppExeName}"
Name: "{group}\卸载 {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; IconFilename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Registry]
; 开机静默自启（--minimized 直接进托盘，不弹主窗）；仅在用户主动勾选可选任务时写入
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "POE2AllInOneHelper"; ValueData: """{app}\{#AppExeName}"" --minimized"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\{#AppExeName}"; Description: "{cm:LaunchApp}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; 兜底清理用户手动调用 Python 时可能产生的 __pycache__ 字节码目录，确保卸载后安装目录 0 残留
Type: filesandordirs; Name: "{app}\core\__pycache__"
Type: filesandordirs; Name: "{app}\core\filter_vendor\__pycache__"
Type: filesandordirs; Name: "{app}\core\price_vendor\__pycache__"

[Code]
const
  WebView2ClientKey = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  WebView2DownloadUrl = 'https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/#download-section';

function GetDefaultInstallDir(Param: String): String;
begin
  { 优先 E:\Program Files\POE2-ToolBox（数据盘/Bundles 盘常见位置）；无 E: 盘时回退系统自动选择目录 }
  if DirExists('E:\') then
    Result := 'E:\Program Files\POE2-ToolBox'
  else
    Result := ExpandConstant('{autopf}\POE2-ToolBox');
end;

function QueryWebView2Pv(RootKey: Integer; SubKey: String): Boolean;
var
  Pv: String;
begin
  Result := False;
  if RegQueryStringValue(RootKey, SubKey + '\' + WebView2ClientKey, 'pv', Pv) then
  begin
    Pv := Trim(Pv);
    if (Pv <> '') and (Pv <> '0.0.0.0') then
      Result := True;
  end;
end;

function IsWebView2RuntimeInstalled(): Boolean;
begin
  Result :=
    QueryWebView2Pv(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients') or
    QueryWebView2Pv(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients') or
    QueryWebView2Pv(HKCU, 'Software\Microsoft\EdgeUpdate\Clients');
end;

function InitializeSetup(): Boolean;
var
  ErrorCode: Integer;
begin
  Result := True;
  if (not WizardSilent) and (not IsWebView2RuntimeInstalled()) then
  begin
    if MsgBox('未检测到 Microsoft Edge WebView2 Runtime。' + #13#10 +
      'POE2 全能助手 依赖 WebView2 显示主控台与查价悬浮窗；缺少时程序无法启动。' + #13#10#13#10 +
      '是否立即打开微软官方下载页面？（安装完成后可继续安装本程序）',
      mbConfirmation, MB_YESNO or MB_DEFBUTTON1) = IDYES then
    begin
      ShellExec('open', WebView2DownloadUrl, '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode);
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataDir: String;
begin
  if (CurUninstallStep = usPostUninstall) and (not UninstallSilent) then
  begin
    DataDir := ExpandConstant('{localappdata}\POE2-ToolBox');
    if DirExists(DataDir) then
    begin
      { 默认选「否/保留」：用户数据目录含游戏首次基线备份，防误删 }
      if MsgBox('是否同时删除用户数据目录？' + #13#10#13#10 +
        DataDir + #13#10 +
        '该目录包含配置、行情缓存、日志，以及【游戏首次基线备份】（删除后无法恢复）。' + #13#10#13#10 +
        '强烈建议选择「否」保留，以便下次安装/升级后继续使用。' + #13#10 +
        '（点击「是」将彻底删除该数据目录，默认按钮为「否」）',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      begin
        DelTree(DataDir, True, True, True);
      end;
    end;
  end;
end;

[Messages]
; 补充通用提示文案
SetupLdrStartupMessage=正在准备安装...

[CustomMessages]
CreateDesktopIcon=创建桌面快捷方式(&D)
AutoStartTask=开机静默自启（托盘运行，--minimized 不弹主窗）
OptionalTasks=可选设置：
LaunchApp=立即启动 POE2 全能助手