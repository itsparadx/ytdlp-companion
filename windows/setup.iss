; The Windows setup file. Build it with: npm run setup
; It brings its own Python, copies the files, and lets install.py do the rest, so
; that both ways of installing behave the same.

#ifndef Version
  #error Build with scripts/build_setup.py
#endif
#define Name "yt-dlp Companion"
#define Url "https://github.com/itsparadx/ytdlp-companion"

[Setup]
; Never change AppId: Windows uses it to recognize an earlier version.
AppId={{6E0B5B0C-0B1F-4C0E-9C55-7D1E3C5B8A42}
AppName={#Name}
AppVersion={#Version}
AppVerName={#Name} {#Version}
AppPublisher=itsparadx
AppPublisherURL={#Url}
AppSupportURL={#Url}/issues
VersionInfoVersion={#Version}
; The folder install.py uses too, so either one updates the other.
DefaultDirName={localappdata}\ytdlp-companion
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CloseApplications=no
WizardStyle=modern
SetupIconFile={#Build}\icon.ico
UninstallDisplayIcon={app}\setup\icon.ico
UninstallDisplayName={#Name}
Compression=lzma2/max
SolidCompression=yes
OutputDir={#Root}\dist
OutputBaseFilename=ytdlp-companion-setup-{#Version}

[Messages]
WizardSelectTasks=Install {#Name}
SelectTasksDesc=A download button for yt-dlp in your browser.
SelectTasksLabel2=Downloads need three free programs: yt-dlp, ffmpeg and Deno. Setup can get the ones you do not have, using winget from Microsoft.

[Tasks]
Name: tools; Description: "Install what is missing (recommended)"

[InstallDelete]
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\setup"

[Files]
Source: "{#Build}\python\*"; DestDir: "{app}\python"; Flags: ignoreversion recursesubdirs
Source: "{#Build}\icon.ico"; DestDir: "{app}\setup"; Flags: ignoreversion
Source: "{#Root}\install.py"; DestDir: "{app}\setup"; Flags: ignoreversion
Source: "{#Root}\LICENSE"; DestDir: "{app}\setup"; Flags: ignoreversion
Source: "{#Root}\host\ytdlp_companion_host.py"; DestDir: "{app}\setup\host"; Flags: ignoreversion
Source: "{#Root}\extension\*"; DestDir: "{app}\setup\extension"; Flags: ignoreversion recursesubdirs

[UninstallRun]
Filename: "{app}\python\python.exe"; Parameters: "-B ""{app}\setup\install.py"" --uninstall --base-dir ""{app}"""; Flags: runhidden; RunOnceId: "Unregister"

[Code]
const
  EM_SETSEL = $B1;
  WM_COPY = $301;
  ToolsMissing = 3; { exit code of install.py --get-tools }

var
  PageEdit, FolderEdit: TNewEdit;
  PageButton, FolderButton: TNewButton;
  FolderLabel, UpdateLabel: TNewStaticText;
  Problem: String;

{ A browser keeps the helper running, which locks its files. This ends only the
  helper that runs from our own folder, together with its downloads. }
procedure StopHelper;
var
  Locator, Service, Processes, Process: Variant;
  I, ResultCode: Integer;
begin
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Locator.ConnectServer('.', 'root\CIMV2');
    Processes := Service.ExecQuery('SELECT ProcessId, ExecutablePath FROM Win32_Process WHERE Name = "python.exe"');
    for I := 0 to Processes.Count - 1 do
    begin
      Process := Processes.ItemIndex(I);
      if not VarIsNull(Process.ExecutablePath) then
        if CompareText(Process.ExecutablePath, ExpandConstant('{app}\python\python.exe')) = 0 then
          Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /PID ' + IntToStr(Process.ProcessId), '',
            SW_HIDE, ewWaitUntilTerminated, ResultCode);
    end;
  except
    Log('Could not look for a running helper: ' + GetExceptionMessage);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopHelper;
  Result := '';
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usUninstall then
    StopHelper;
end;

procedure CurStepChanged(Step: TSetupStep);
var
  Parameters: String;
  ResultCode: Integer;
begin
  if Step <> ssPostInstall then
    Exit;
  Parameters := ExpandConstant('-B "{app}\setup\install.py" --base-dir "{app}"');
  if WizardIsTaskSelected('tools') then
  begin
    Parameters := Parameters + ' --get-tools';
    WizardForm.StatusLabel.Caption := 'Installing yt-dlp, ffmpeg and Deno where missing. This can take a few minutes...';
    WizardForm.FilenameLabel.Caption := '';
  end;
  if not ExecAndLogOutput(ExpandConstant('{app}\python\python.exe'), Parameters, '', SW_HIDE,
    ewWaitUntilTerminated, ResultCode, nil) then
    ResultCode := -1;
  if ResultCode = ToolsMissing then
    Problem := 'yt-dlp, ffmpeg or Deno could not be installed. Open Terminal and run: winget install yt-dlp.yt-dlp'
  else if ResultCode <> 0 then
    Problem := 'The helper could not be set up. Please run this setup again. If that does not help, report it at {#Url}/issues';
end;

{ /VERYSILENT callers see from the exit code that something is missing. }
function GetCustomSetupExitCode: Integer;
begin
  if Problem <> '' then
    Result := 10
  else
    Result := 0;
end;

procedure CopyClick(Sender: TObject);
var
  Edit: TNewEdit;
begin
  if Sender = PageButton then
    Edit := PageEdit
  else
    Edit := FolderEdit;
  SendMessage(Edit.Handle, EM_SETSEL, 0, -1);
  SendMessage(Edit.Handle, WM_COPY, 0, 0);
  PageButton.Caption := 'Copy';
  FolderButton.Caption := 'Copy';
  TNewButton(Sender).Caption := 'Copied';
end;

procedure AddCopyRow(var Edit: TNewEdit; var Button: TNewButton);
begin
  Edit := TNewEdit.Create(WizardForm);
  Edit.Parent := WizardForm.FinishedPage;
  Edit.ReadOnly := True;
  Button := TNewButton.Create(WizardForm);
  Button.Parent := WizardForm.FinishedPage;
  Button.Caption := 'Copy';
  Button.OnClick := @CopyClick;
end;

procedure PlaceCopyRow(Edit: TNewEdit; Button: TNewButton; Top: Integer);
begin
  Button.Width := ScaleX(70);
  Button.Height := Edit.Height + ScaleY(2);
  Button.Left := WizardForm.FinishedLabel.Left + WizardForm.FinishedLabel.Width - Button.Width;
  Button.Top := Top - ScaleY(1);
  Edit.Left := WizardForm.FinishedLabel.Left;
  Edit.Top := Top;
  Edit.Width := Button.Left - Edit.Left - ScaleX(6);
end;

procedure InitializeWizard;
begin
  AddCopyRow(PageEdit, PageButton);
  FolderLabel := TNewStaticText.Create(WizardForm);
  FolderLabel.Parent := WizardForm.FinishedPage;
  FolderLabel.AutoSize := False;
  FolderLabel.WordWrap := True;
  AddCopyRow(FolderEdit, FolderButton);
  UpdateLabel := TNewStaticText.Create(WizardForm);
  UpdateLabel.Parent := WizardForm.FinishedPage;
  UpdateLabel.AutoSize := False;
  UpdateLabel.WordWrap := True;
end;

procedure CurPageChanged(PageId: Integer);
var
  Text: String;
begin
  if PageId = wpSelectTasks then
    WizardForm.NextButton.Caption := SetupMessage(msgButtonInstall); { there is no page after it }
  if PageId <> wpFinished then
    Exit;
  Text := '';
  if Problem <> '' then
    Text := Problem + #13#10#13#10;
  WizardForm.FinishedHeadingLabel.Caption := 'Now add it to your browser';
  WizardForm.FinishedLabel.Caption := Text +
    '1. Open this address in Chrome, Edge or Brave:';
  WizardForm.FinishedLabel.AdjustHeight;
  PageEdit.Text := 'chrome://extensions';
  PlaceCopyRow(PageEdit, PageButton, WizardForm.FinishedLabel.Top + WizardForm.FinishedLabel.Height + ScaleY(6));
  FolderLabel.Left := WizardForm.FinishedLabel.Left;
  FolderLabel.Width := WizardForm.FinishedLabel.Width;
  FolderLabel.Top := PageEdit.Top + PageEdit.Height + ScaleY(12);
  FolderLabel.Caption := '2. Turn on Developer mode.' + #13#10 +
    '3. Click Load unpacked, paste this folder and choose Select Folder:';
  FolderLabel.AdjustHeight;
  FolderEdit.Text := ExpandConstant('{app}\extension');
  PlaceCopyRow(FolderEdit, FolderButton, FolderLabel.Top + FolderLabel.Height + ScaleY(6));
  UpdateLabel.Left := WizardForm.FinishedLabel.Left;
  UpdateLabel.Width := WizardForm.FinishedLabel.Width;
  UpdateLabel.Top := FolderEdit.Top + FolderEdit.Height + ScaleY(20);
  UpdateLabel.Caption := 'Already added it before? Open its popup and click Reload extension if it asks.';
  UpdateLabel.AdjustHeight;
end;
