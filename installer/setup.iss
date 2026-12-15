; Inno Setup 6.6+ for native dark wizard support.
#if VER < EncodeVer(6,6,0)
  #error Inno Setup 6.6 or newer is required for the modern dark wizard.
#endif
#ifndef MyAppName
  #define MyAppName "trycycle"
#endif
#ifndef MyAppVersion
  #define MyAppVersion "0.1.0"
#endif
#ifndef MyAppExe
  #define MyAppExe "trycycle.exe"
#endif
#ifndef MyAppFilename
  #define MyAppFilename "trycycle"
#endif
#ifndef PayloadDir
  #define PayloadDir "dist\app"
#endif

[Setup]
SourceDir=..
AppId={{bef252e9-0181-5c25-10d3-584a0804e165}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
DefaultDirName={localappdata}\Programs\trycycle
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
WizardStyle=modern dark
DisableWelcomePage=no
SetupIconFile=assets\installer\app.ico
WizardSmallImageFile=assets\installer\wizard-small-58.png,assets\installer\wizard-small-77.png,assets\installer\wizard-small-97.png,assets\installer\wizard-small-116.png,assets\installer\wizard-small-124.png,assets\installer\wizard-small-143.png,assets\installer\wizard-small-159.png
WizardImageFile=assets\installer\wizard-large-164x314.png,assets\installer\wizard-large-202x386.png,assets\installer\wizard-large-269x515.png,assets\installer\wizard-large-336x643.png,assets\installer\wizard-large-403x772.png,assets\installer\wizard-large-430x824.png,assets\installer\wizard-large-498x953.png,assets\installer\wizard-large-534x1022.png
WizardImageStretch=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=dist\installer
OutputBaseFilename={#MyAppFilename}-{#MyAppVersion}-win64
UninstallDisplayIcon={app}\{#MyAppExe}
Compression=lzma2
SolidCompression=yes

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent
